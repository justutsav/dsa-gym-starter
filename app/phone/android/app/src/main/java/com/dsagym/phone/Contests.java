package com.dsagym.phone;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.format.DateFormat;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The contests and their alarms. The phone reads the platforms' public contest lists itself (no laptop, no server, no
 * login), keeps them in the SharedPreferences "contests", and sets one alarm clock per contest, lead(c) before its start.
 * The readers follow app/shared/contests.ts, the laptop's: change both together.
 */
final class Contests {

    static final String TAG = "DsaGymContests";
    static final long MIN = 60_000L;
    /** His choices (the page's settings sheet): the only values set() stores and the readers accept */
    static final int[] LEADS = { 5, 10, 15, 30, 60 };
    static final int[] SNOOZES = { 5, 10, 15 };
    static final int[] RINGS = { 1, 5, 10 };
    static final int[] MORNINGS = { 7, 8, 9 }; // hour of the morning list (its switch is morningOn)
    static final int[] HEADS = { 15, 30, 60, 120 }; // minutes before the start (its switch is notif)
    /** with nothing chosen: version 0.1.4's constants (15, 5, 10), the morning list at 8:00, the heads-up 60 min before */
    static final int LEAD_DEFAULT = 15, SNOOZE_DEFAULT = 5, RING_DEFAULT = 10, MORNING_DEFAULT = 8, HEADS_DEFAULT = 60;
    static final String[] PLATFORMS = { "codeforces", "leetcode", "codechef", "hackerrank" };
    private static final String UA =
        "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
    /** its own lock: refresh() holds the class lock through the network reads, and prefs() must not wait for them */
    private static final Object MOVING = new Object();

    private Contests() {}

    static SharedPreferences prefs(Context c) {
        SharedPreferences sp = c.getSharedPreferences("contests", Context.MODE_PRIVATE);
        synchronized (MOVING) {
            if (!sp.contains("notif")) move(sp);
        }
        return sp;
    }

    /** v0.1.5's settings become v0.1.6's, once: the "notif" key marks it done, and it is written in the same commit */
    private static void move(SharedPreferences sp) {
        // raw values: a stored 0 (morning off, heads-up off) must not read as the default
        Moved m = Moved.of(sp.getBoolean("on", true), sp.getString("style", "alarm"), sp.getInt("lead", LEAD_DEFAULT),
            sp.contains("heads") ? sp.getInt("heads", 0) : null);
        int hour = sp.getInt("morning", MORNING_DEFAULT);
        sp.edit().putBoolean("on", m.alarm).putBoolean("notif", m.notif).putInt("heads", m.heads)
            .putBoolean("morningOn", hour != 0).putInt("morning", hour == 0 ? MORNING_DEFAULT : hour)
            .remove("style").commit();
    }

    /** a stored choice, or its default when unset or not one of the allowed values */
    static int choice(Context c, String name, int[] allowed, int def) {
        int v = prefs(c).getInt(name, def);
        for (int a : allowed) if (a == v) return v;
        return def;
    }

    static long lead(Context c) {
        return choice(c, "lead", LEADS, LEAD_DEFAULT) * MIN;
    }

    static long snoozeFor(Context c) {
        return choice(c, "snooze", SNOOZES, SNOOZE_DEFAULT) * MIN;
    }

    static long ringFor(Context c) {
        return choice(c, "ringFor", RINGS, RING_DEFAULT) * MIN;
    }

    static String key(JSONObject x) {
        return x.optString("platform") + ":" + x.optString("id");
    }

    static String platformName(String id) {
        switch (id) {
            case "codeforces":
                return "Codeforces";
            case "leetcode":
                return "LeetCode";
            case "codechef":
                return "CodeChef";
            case "hackerrank":
                return "HackerRank";
            default:
                return "DSA Gym";
        }
    }

    /** the phone's clock setting: "20:00", or "8:00 PM" on a 12-hour phone */
    static String hhmm(Context c, long ms) {
        return new SimpleDateFormat(DateFormat.is24HourFormat(c) ? "HH:mm" : "h:mm a", Locale.US).format(new Date(ms));
    }

    /** "3 h 12 min", "12 min", "2 d 4 h": the two largest units, as the web page says it (phone/src/time.ts) */
    static String span(long ms) {
        long m = Math.max(0, Math.round(ms / 60000.0));
        if (m < 60) return m + " min";
        if (m < 1440) return (m / 60) + " h" + (m % 60 > 0 ? " " + (m % 60) + " min" : "");
        return (m / 1440) + " d" + ((m % 1440) / 60 > 0 ? " " + ((m % 1440) / 60) + " h" : "");
    }

    /** {at, errors, list}: what the last read left, or {} before the first */
    static JSONObject load(Context c) {
        try {
            return new JSONObject(prefs(c).getString("data", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** a stored list of strings (platforms off, contests muted, alarms set); anything else reads as empty */
    static Set<String> strings(SharedPreferences sp, String name) {
        Set<String> out = new HashSet<>();
        try {
            JSONArray a = new JSONArray(sp.getString(name, "[]"));
            for (int i = 0; i < a.length(); i++) if (a.opt(i) instanceof String) out.add(a.getString(i));
        } catch (JSONException ignored) {}
        return out;
    }

    static void put(JSONObject o, String k, Object v) {
        try {
            o.put(k, v);
        } catch (JSONException ignored) {}
    }

    /** Reads every list. A platform that fails keeps the contests it gave before and says why. Then sets the alarms. */
    static synchronized void refresh(Context c) {
        JSONArray old = load(c).optJSONArray("list");
        List<JSONObject> all = new ArrayList<>();
        JSONObject errors = new JSONObject();
        TreeMap<String, Integer> counts = new TreeMap<>();
        for (String p : PLATFORMS) {
            List<JSONObject> got = new ArrayList<>();
            try {
                got = read(p);
            } catch (Exception e) {
                put(errors, p, why(e));
                if (old != null) for (int i = 0; i < old.length(); i++) {
                    JSONObject x = old.optJSONObject(i);
                    if (x != null && p.equals(x.optString("platform"))) got.add(x);
                }
            }
            all.addAll(got);
        }
        long now = System.currentTimeMillis();
        all.removeIf((x) -> x.optLong("start") + x.optLong("minutes") * MIN <= now);
        all.sort((a, b) -> a.optLong("start") != b.optLong("start")
            ? Long.compare(a.optLong("start"), b.optLong("start"))
            : a.optString("name").compareTo(b.optString("name")));
        for (JSONObject x : all) counts.merge(x.optString("platform"), 1, Integer::sum);
        JSONObject out = new JSONObject();
        put(out, "at", now);
        put(out, "errors", errors);
        put(out, "list", new JSONArray(all));
        prefs(c).edit().putString("data", out.toString()).commit();
        Log.i(TAG, "read " + all.size() + " contests " + counts + ", errors " + errors);
        schedule(c);
    }

    private static JSONObject contest(String platform, String id, String name, long start, long minutes, String url) {
        return contest(platform, id, name, start, minutes, url, null);
    }

    /** hrRated: HackerRank's own `rated` field; the other platforms' come from the name (Rated.java) */
    private static JSONObject contest(String platform, String id, String name, long start, long minutes, String url, Object hrRated) {
        JSONObject x = new JSONObject();
        Boolean rated = Rated.of(platform, name, hrRated);
        put(x, "rated", rated == null ? JSONObject.NULL : rated);
        put(x, "platform", platform);
        put(x, "id", id);
        put(x, "name", name);
        put(x, "start", start);
        put(x, "minutes", minutes);
        put(x, "url", url);
        return x;
    }

    private static List<JSONObject> read(String p) throws Exception {
        List<JSONObject> out = new ArrayList<>();
        switch (p) {
            case "codeforces": {
                JSONArray a = new JSONObject(get("https://codeforces.com/api/contest.list?gym=false", null)).getJSONArray("result");
                for (int i = 0; i < a.length(); i++) {
                    JSONObject c = a.getJSONObject(i);
                    String phase = c.optString("phase");
                    if (!(phase.equals("BEFORE") || phase.equals("CODING")) || !c.has("startTimeSeconds")) continue;
                    long id = c.getLong("id");
                    out.add(contest(p, String.valueOf(id), c.getString("name"), c.getLong("startTimeSeconds") * 1000,
                        Math.round(c.optLong("durationSeconds") / 60.0), "https://codeforces.com/contests/" + id));
                }
                break;
            }
            case "leetcode": {
                String q = "{\"query\":\"{ topTwoContests { title titleSlug startTime duration } }\"}";
                JSONArray a = new JSONObject(get("https://leetcode.com/graphql", q)).getJSONObject("data").getJSONArray("topTwoContests");
                for (int i = 0; i < a.length(); i++) {
                    JSONObject c = a.getJSONObject(i);
                    String slug = c.getString("titleSlug");
                    out.add(contest(p, slug, c.getString("title"), c.getLong("startTime") * 1000,
                        Math.round(c.optLong("duration") / 60.0), "https://leetcode.com/contest/" + slug));
                }
                break;
            }
            case "codechef": {
                JSONObject j = new JSONObject(get("https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all", null));
                for (String part : new String[] { "present_contests", "future_contests" }) {
                    JSONArray a = j.optJSONArray(part);
                    if (a == null) continue;
                    for (int i = 0; i < a.length(); i++) {
                        JSONObject c = a.getJSONObject(i);
                        String iso = c.optString("contest_start_date_iso");
                        if (iso.isEmpty()) continue;
                        long minutes;
                        try {
                            minutes = Long.parseLong(c.optString("contest_duration").trim());
                        } catch (NumberFormatException e) {
                            minutes = 0;
                        }
                        String code = c.getString("contest_code");
                        out.add(contest(p, code, c.getString("contest_name"), OffsetDateTime.parse(iso).toInstant().toEpochMilli(), minutes,
                            "https://www.codechef.com/" + code));
                    }
                }
                break;
            }
            case "hackerrank": {
                JSONArray a = new JSONObject(get("https://www.hackerrank.com/rest/contests/upcoming?limit=30", null)).getJSONArray("models");
                for (int i = 0; i < a.length(); i++) {
                    JSONObject c = a.getJSONObject(i);
                    long s = c.optLong("epoch_starttime");
                    if (s == 0 || c.optBoolean("ended")) continue;
                    String slug = c.getString("slug");
                    out.add(contest(p, slug, c.getString("name"), s * 1000, Math.round((c.optLong("epoch_endtime", s) - s) / 60.0),
                        "https://www.hackerrank.com/contests/" + slug, c.opt("rated")));
                }
                break;
            }
            default:
                break;
        }
        return out;
    }

    /** GET, or POST of JSON (LeetCode's GraphQL) when body is given */
    private static String get(String url, String body) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setConnectTimeout(20000);
            h.setReadTimeout(20000);
            h.setRequestProperty("User-Agent", UA);
            h.setRequestProperty("Accept", "application/json");
            if (body != null) {
                h.setRequestMethod("POST");
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json");
                h.setRequestProperty("Referer", "https://leetcode.com/contest/");
                try (OutputStream o = h.getOutputStream()) {
                    o.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = h.getResponseCode();
            if (code / 100 != 2) throw new IOException("HTTP " + code);
            try (InputStream in = h.getInputStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
                return b.toString("UTF-8");
            }
        } finally {
            h.disconnect();
        }
    }

    static String why(Exception e) {
        if (e instanceof UnknownHostException) return "no internet";
        String m = e.getMessage();
        if (m == null || m.isEmpty()) return e.getClass().getSimpleName();
        return m.length() > 120 ? m.substring(0, 120) : m;
    }

    /** The contests he follows, soonest first, not started yet: platform on, rated when "Rated only" is on, bell on. */
    static List<JSONObject> followed(Context c) {
        SharedPreferences sp = prefs(c);
        List<JSONObject> out = new ArrayList<>();
        Set<String> off = strings(sp, "off");
        Set<String> muted = strings(sp, "muted");
        boolean ratedOnly = sp.getBoolean("ratedOnly", false);
        JSONArray list = load(c).optJSONArray("list");
        long now = System.currentTimeMillis();
        if (list != null) for (int i = 0; i < list.length(); i++) {
            JSONObject x = list.optJSONObject(i);
            if (x == null || off.contains(x.optString("platform")) || muted.contains(key(x)) || x.optLong("start") <= now) continue;
            // unknown counts as not rated, as on the laptop's Contests page
            if (ratedOnly && !Boolean.TRUE.equals(x.opt("rated"))) continue;
            out.add(x);
        }
        return out;
    }

    /** The contests that ring, soonest first: alarms on, followed, alarm time still ahead. */
    static List<JSONObject> wanted(Context c) {
        List<JSONObject> out = new ArrayList<>();
        if (!prefs(c).getBoolean("on", true)) return out;
        long lead = lead(c), now = System.currentTimeMillis();
        for (JSONObject x : followed(c)) if (x.optLong("start") - lead > now) out.add(x);
        return out;
    }

    /** One alarm clock per wanted contest (setting it again moves it); the ones set before and no longer wanted go. */
    static synchronized void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        SharedPreferences sp = prefs(c);
        Set<String> set = new HashSet<>();
        long lead = lead(c);
        for (JSONObject x : wanted(c)) {
            try {
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(x.optLong("start") - lead, openApp(c)), ring(c, x, "contest"));
                set.add(key(x));
            } catch (SecurityException e) {
                Log.e(TAG, "exact alarms are not allowed", e);
                break;
            }
        }
        for (String k : strings(sp, "set")) {
            if (set.contains(k)) continue;
            PendingIntent pi = PendingIntent.getBroadcast(c, 0, ringIntent(c, k, "contest"), PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
        sp.edit().putString("set", new JSONArray(set).toString()).commit();
        Log.i(TAG, "alarms set: " + set.size());
        notes(c, am, sp);
    }

    /** The notes (AlarmReceiver.note): the morning list at its hour, a heads-up before each followed contest. */
    private static void notes(Context c, AlarmManager am, SharedPreferences sp) {
        Set<String> set = new HashSet<>();
        long now = System.currentTimeMillis();
        try {
            int heads = choice(c, "heads", HEADS, HEADS_DEFAULT);
            if (sp.getBoolean("notif", true)) for (JSONObject x : followed(c)) {
                long at = x.optLong("start") - heads * MIN;
                if (at <= now) continue;
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, note(c, "heads/" + key(x), x));
                set.add("heads/" + key(x));
            }
            if (sp.getBoolean("morningOn", true)) {
                int hour = choice(c, "morning", MORNINGS, MORNING_DEFAULT);
                // the next time the clock shows hour:00; the receiver says nothing on a day with no contest
                Calendar at = Calendar.getInstance();
                at.set(Calendar.HOUR_OF_DAY, hour);
                at.set(Calendar.MINUTE, 0);
                at.set(Calendar.SECOND, 0);
                at.set(Calendar.MILLISECOND, 0);
                if (at.getTimeInMillis() <= now) at.add(Calendar.DAY_OF_MONTH, 1);
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.getTimeInMillis(), note(c, "morning", null));
                set.add("morning");
            }
        } catch (SecurityException e) {
            Log.e(TAG, "exact alarms are not allowed", e);
        }
        for (String k : strings(sp, "notes")) {
            if (set.contains(k)) continue;
            PendingIntent pi = PendingIntent.getBroadcast(c, 0, noteIntent(c, k), PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
        sp.edit().putString("notes", new JSONArray(set).toString()).commit();
        Log.i(TAG, "notes set: " + set.size());
    }

    /** what: "morning" or "heads/<contest key>". The data URI makes each its own alarm. */
    private static Intent noteIntent(Context c, String what) {
        return new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.NOTE).setData(Uri.parse("dsagym://note/" + Uri.encode(what)));
    }

    private static PendingIntent note(Context c, String what, JSONObject x) {
        Intent i = noteIntent(c, what);
        if (x != null) i.putExtra("contest", x.toString());
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** kind: contest (set by schedule) or snooze. The data URI makes each its own alarm. */
    private static Intent ringIntent(Context c, String key, String kind) {
        return new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.RING).setData(Uri.parse("dsagym://" + kind + "/" + Uri.encode(key)));
    }

    private static PendingIntent ring(Context c, JSONObject x, String kind) {
        Intent i = ringIntent(c, key(x), kind).putExtra("contest", x.toString());
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE);
    }

    static void snooze(Context c, JSONObject x) {
        long at = System.currentTimeMillis() + snoozeFor(c);
        c.getSystemService(AlarmManager.class).setAlarmClock(new AlarmManager.AlarmClockInfo(at, openApp(c)), ring(c, x, "snooze"));
        Log.i(TAG, "snoozed " + key(x) + " to " + hhmm(c, at));
    }
}
