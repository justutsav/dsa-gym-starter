# Prints the two leetcode.com cookies of the browser he signed in with last, and that browser's id (shared/browsers.ts),
# as JSON on stdout, for the gym server's pipe (shared/leetcode.ts runs it with python3 -I for each LeetCode call).
# Looks in every profile of the Chromium family (Brave, Chrome, Edge, Vivaldi, Opera, Chromium) and the Firefox family.
# With --check it prints the browser's id only: is there a login, and where? (Settings asks this.)
# On failure it prints one code word on stderr, and on a second line the ids of the browsers it looked in, and exits 1:
# no traceback, which could carry cookie bytes.
import glob, hashlib, json, os, shutil, sqlite3, subprocess, sys, tempfile, time

MAC = sys.platform == 'darwin'


def die(code, seen=()):
    sys.stderr.write(code + '\n' + ' '.join(seen) + '\n')
    sys.exit(1)


if MAC:
    # macOS: AES comes from the system (CommonCrypto), so no pip module is needed; python3 -I could not see a --user one
    import ctypes
    _cc = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    _cc.CCCrypt.restype = ctypes.c_int32
    _cc.CCCrypt.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_size_t,
                            ctypes.c_char_p, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p, ctypes.c_size_t,
                            ctypes.POINTER(ctypes.c_size_t)]

    def aes_cbc_decrypt(key, data):
        out = ctypes.create_string_buffer(len(data))
        moved = ctypes.c_size_t(0)
        # kCCDecrypt, kCCAlgorithmAES, no options (CBC, padding left in: read() strips it)
        if _cc.CCCrypt(1, 0, 0, key, len(key), b' ' * 16, data, len(data), out, len(data), ctypes.byref(moved)) != 0:
            raise ValueError('CCCrypt failed')
        return out.raw[:moved.value]
else:
    try:
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    except Exception:
        Cipher = None  # a Firefox login needs no key: only a Chromium one says so (NeedKeyring)

    def aes_cbc_decrypt(key, data):
        if not Cipher:
            raise NeedKeyring('no-module')
        d = Cipher(algorithms.AES(key), modes.CBC(b' ' * 16)).decryptor()
        return d.update(data) + d.finalize()

# id, the folder that holds its profiles, the keyring (Linux) or keychain (macOS) item with its key
if MAC:
    BASE = '~/Library/Application Support/'
    CHROMIUM = [('brave', ['BraveSoftware/Brave-Browser'], 'Brave Safe Storage'),
                ('chrome', ['Google/Chrome'], 'Chrome Safe Storage'),
                ('edge', ['Microsoft Edge'], 'Microsoft Edge Safe Storage'),
                ('arc', ['Arc/User Data'], 'Arc Safe Storage'),
                ('vivaldi', ['Vivaldi'], 'Vivaldi Safe Storage'),
                ('opera', ['com.operasoftware.Opera'], 'Opera Safe Storage'),
                ('chromium', ['Chromium'], 'Chromium Safe Storage')]
    FIREFOX = [('firefox', ['Firefox/Profiles']), ('zen', ['zen/Profiles']), ('librewolf', ['librewolf/Profiles'])]
else:
    # a snap or a flatpak keeps its own home
    BASE = '~/'
    CHROMIUM = [('brave', ['.config/BraveSoftware/Brave-Browser', 'snap/brave/current/.config/BraveSoftware/Brave-Browser',
                           '.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser'], 'Brave Safe Storage'),
                ('chrome', ['.config/google-chrome', '.var/app/com.google.Chrome/config/google-chrome'], 'Chrome Safe Storage'),
                ('edge', ['.config/microsoft-edge', '.var/app/com.microsoft.Edge/config/microsoft-edge'], 'Chromium Safe Storage'),
                ('vivaldi', ['.config/vivaldi'], 'Chrome Safe Storage'),
                ('opera', ['.config/opera', 'snap/opera/current/.config/opera'], 'Chromium Safe Storage'),
                ('chromium', ['.config/chromium', 'snap/chromium/common/chromium'], 'Chromium Safe Storage')]
    FIREFOX = [('firefox', ['.mozilla/firefox', 'snap/firefox/common/.mozilla/firefox', '.var/app/org.mozilla.firefox/.mozilla/firefox']),
               ('zen', ['.zen', '.var/app/app.zen_browser.zen/.zen']), ('librewolf', ['.librewolf'])]


class NeedKeyring(Exception):
    pass


def keyring_secret(label):
    """The browser's key from the desktop keyring (needed for v11 cookies). None: no keyring or no such item."""
    try:
        import secretstorage
    except Exception:
        raise NeedKeyring('no-module')
    try:
        conn = secretstorage.dbus_init()
        for coll in secretstorage.get_all_collections(conn):
            if coll.is_locked():
                continue
            for it in coll.get_all_items():
                if it.get_label() == label:
                    return it.get_secret()
    except Exception:
        pass
    raise NeedKeyring('keyring-locked')


def keychain_secret(service):
    """macOS: the browser's key from the login keychain. The first read makes macOS ask (Always Allow keeps it quiet)."""
    try:
        r = subprocess.run(['/usr/bin/security', 'find-generic-password', '-w', '-s', service], capture_output=True, timeout=110)
    except Exception:
        raise NeedKeyring('keychain')
    if r.returncode != 0:
        raise NeedKeyring('keychain')
    return r.stdout.rstrip(b'\n')


# The tag of cookies encrypted with the stored key: v10 on macOS (keychain), v11 on Linux (keyring)
STORED = b'v10' if MAC else b'v11'


def stored_key(label):
    if MAC:
        return hashlib.pbkdf2_hmac('sha1', keychain_secret(label), b'saltysalt', 1003, 16)
    return hashlib.pbkdf2_hmac('sha1', keyring_secret(label), b'saltysalt', 1, 16)


WANTED = ('LEETCODE_SESSION', 'csrftoken')
FROM_1601 = 11644473600 * 10**6  # Chromium counts microseconds from 1601


def chromium_rows(db):
    """Its two LeetCode cookies, still encrypted: {name: bytes}, and when he signed in. An ended one is left out."""
    # immutable: the browser keeps the file open; this reads it without a lock
    con = sqlite3.connect('file:' + db + '?immutable=1', uri=True)
    version = int(con.execute("select value from meta where key='version'").fetchone()[0])
    out, made, now = {}, 0, int(time.time() * 10**6) + FROM_1601
    for name, enc, at, ends in con.execute(
            "select name, encrypted_value, creation_utc, expires_utc from cookies where host_key in ('.leetcode.com','leetcode.com') "
            "and name in ('LEETCODE_SESSION','csrftoken') order by expires_utc"):
        if ends and ends < now:
            continue
        out[name] = bytes(enc)
        if name == 'LEETCODE_SESSION':
            made = at - FROM_1601
    return out, made, version


def chromium_open(rows, version, label):
    # Linux v10: a browser with no keyring (WSL, a bare window manager) encrypts with Chromium's fixed password "peanuts"
    keys = {} if MAC else {b'v10': hashlib.pbkdf2_hmac('sha1', b'peanuts', b'saltysalt', 1, 16)}
    out = {}
    for name, enc in rows.items():
        tag = enc[:3]
        if tag == STORED and tag not in keys:
            keys[tag] = stored_key(label)
        if tag not in keys:
            continue
        plain = aes_cbc_decrypt(keys[tag], enc[3:])
        plain = plain[:-plain[-1]]  # PKCS#7 padding
        if version >= 24:
            plain = plain[32:]  # cookie db version 24+: a sha256 of the host comes first
        out[name] = plain.decode('ascii')
    return out


def firefox_rows(db):
    """Firefox keeps cookies unencrypted, locks the file and leaves the newest ones in its -wal: read a private copy, gone at once."""
    with tempfile.TemporaryDirectory(dir='/dev/shm' if os.path.isdir('/dev/shm') else None) as d:
        for end in ('', '-wal'):
            if os.path.exists(db + end):
                shutil.copy(db + end, os.path.join(d, 'c' + end))
        con = sqlite3.connect(os.path.join(d, 'c'))
        out, made = {}, 0
        for name, value, at, ends in con.execute(
                "select name, value, creationTime, expiry from moz_cookies where host in ('.leetcode.com','leetcode.com') "
                "and name in ('LEETCODE_SESSION','csrftoken')"):
            if ends / (1000 if ends > 10**11 else 1) < time.time():  # milliseconds in newer versions
                continue
            out[name] = value
            if name == 'LEETCODE_SESSION':
                made = at
        con.close()
        return out, made


def profiles(folders, *inside):
    """Every file of the folders' profiles that matches."""
    return [p for f in folders for end in inside for p in glob.glob(os.path.join(glob.escape(os.path.expanduser(BASE + f)), end))]


seen, logins, why = [], [], 'signed-out'  # logins: (when he signed in, browser, how to open it)
for browser, folders, label in CHROMIUM:
    for db in profiles(folders, '*/Cookies', '*/Network/Cookies', 'Cookies'):  # Opera's profile is the folder itself
        if browser not in seen:
            seen.append(browser)
        try:
            rows, made, version = chromium_rows(db)
            if set(rows) == set(WANTED):
                logins.append((made, browser, lambda rows=rows, version=version, label=label: chromium_open(rows, version, label)))
        except Exception:
            why = 'unreadable'
for browser, folders in FIREFOX:
    for db in profiles(folders, '*/cookies.sqlite'):
        if browser not in seen:
            seen.append(browser)
        try:
            rows, made = firefox_rows(db)
            if set(rows) == set(WANTED):
                logins.append((made, browser, lambda rows=rows: rows))
        except Exception:
            why = 'unreadable'

for made, browser, read in sorted(logins, key=lambda x: -x[0]):  # the one he signed in with last
    try:
        out = {'browser': browser} if '--check' in sys.argv else {**read(), 'browser': browser}
    except NeedKeyring as e:
        why, seen = str(e), [browser]
        continue
    except Exception:
        why = 'unreadable'
        continue
    if '--check' in sys.argv or all(out.get(k) for k in WANTED):
        print(json.dumps(out))
        sys.exit(0)
    why = 'unreadable'
die(why if seen else 'no-browser', seen)
