package com.dsagym.phone;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.format.DateFormat;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** The web page's side door (phone/src/alarms.ts): the stored list, his choices, and the alarms they make. */
@CapacitorPlugin(name = "ContestAlarms", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class ContestAlarmsPlugin extends Plugin {

    @Override
    public void load() {
        AlarmReceiver.channel(getContext()); // made now, so Android's settings list it before the first alarm
        AlarmReceiver.notesChannel(getContext());
        try {
            RefreshJob.ensure(getContext());
        } catch (RuntimeException e) {
            // Capacitor drops a plugin whose load() throws, and hides why: say it here, and keep the page working
            Log.e(Contests.TAG, "the 6-hourly read was not booked", e);
        }
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        new Thread(() -> {
            Contests.refresh(getContext());
            call.resolve(state());
        }).start();
    }

    /** on, notif, morningOn, ratedOnly (booleans), off (platforms), muted (contest keys), lead, snooze, ringFor, morning,
     *  heads (one of Contests' allowed numbers): any of them. A value that is not allowed is ignored. */
    @PluginMethod
    public void set(PluginCall call) {
        JSObject d = call.getData();
        SharedPreferences.Editor e = Contests.prefs(getContext()).edit();
        if (d.opt("on") instanceof Boolean) e.putBoolean("on", d.optBoolean("on"));
        if (d.opt("ratedOnly") instanceof Boolean) e.putBoolean("ratedOnly", d.optBoolean("ratedOnly"));
        if (d.opt("notif") instanceof Boolean) e.putBoolean("notif", d.optBoolean("notif"));
        if (d.opt("morningOn") instanceof Boolean) e.putBoolean("morningOn", d.optBoolean("morningOn"));
        pick(d, e, "lead", Contests.LEADS);
        pick(d, e, "snooze", Contests.SNOOZES);
        pick(d, e, "ringFor", Contests.RINGS);
        pick(d, e, "morning", Contests.MORNINGS);
        pick(d, e, "heads", Contests.HEADS);
        JSONArray off = d.optJSONArray("off");
        if (off != null) e.putString("off", off.toString());
        JSONArray muted = d.optJSONArray("muted");
        if (muted != null) {
            // keep only contests still listed, so the list of muted ones does not grow for ever
            Set<String> listed = new HashSet<>();
            JSONArray list = Contests.load(getContext()).optJSONArray("list");
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONObject x = list.optJSONObject(i);
                if (x != null) listed.add(Contests.key(x));
            }
            JSONArray kept = new JSONArray();
            for (int i = 0; i < muted.length(); i++) if (listed.contains(muted.optString(i))) kept.put(muted.optString(i));
            e.putString("muted", kept.toString());
        }
        e.commit();
        Contests.schedule(getContext());
        call.resolve(state());
    }

    /** stores d[name] only when it is a whole number in allowed */
    private static void pick(JSObject d, SharedPreferences.Editor e, String name, int[] allowed) {
        Object v = d.opt(name);
        if (!(v instanceof Number) || ((Number) v).doubleValue() != ((Number) v).intValue()) return;
        for (int a : allowed) if (a == ((Number) v).intValue()) e.putInt(name, a);
    }

    /** Android's own prompt while it still asks; once refused for good (or the channel was turned down), its settings page */
    @PluginMethod
    public void allowNotify(PluginCall call) {
        PermissionState p = getPermissionState("notifications");
        if (Build.VERSION.SDK_INT >= 33 && (p == PermissionState.PROMPT || p == PermissionState.PROMPT_WITH_RATIONALE)) {
            requestPermissionForAlias("notifications", call, "notifyAnswered");
            return;
        }
        NotificationManager nm = getContext().getSystemService(NotificationManager.class);
        String channel = turnedDown(getContext());
        Intent i = nm.areNotificationsEnabled()
            ? new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, channel != null ? channel : AlarmReceiver.CHANNEL)
            : new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        getActivity().startActivity(i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()));
        call.resolve(state());
    }

    @PermissionCallback
    private void notifyAnswered(PluginCall call) {
        call.resolve(state());
    }

    /** Downloads the release's .apk (github.com only) into the cache, then opens Android's installer on it. */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://github.com/")) {
            call.reject("not a release file");
            return;
        }
        // off the main thread: the download; the installer is opened on the UI thread
        new Thread(() -> {
            File apk = new File(getContext().getCacheDir(), "update.apk");
            try {
                download(url, apk);
                PackageInfo info = getContext().getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
                if (info == null || !getContext().getPackageName().equals(info.packageName)) throw new IOException("not this app");
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Activity a = getActivity();
                a.runOnUiThread(() -> a.startActivity(i));
                call.resolve();
            } catch (Exception e) {
                apk.delete(); // a half-written file must never reach the installer
                call.reject(Contests.why(e));
            }
        }).start();
    }

    /** Writes the whole file, sending "install" {part} at each new whole percent. Any failure throws. */
    private void download(String url, File apk) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setConnectTimeout(15000);
            h.setReadTimeout(30000);
            int code = h.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            long total = h.getContentLengthLong(), got = 0;
            long last = -1;
            try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                byte[] buf = new byte[16384];
                for (int n; (n = in.read(buf)) > 0; ) {
                    out.write(buf, 0, n);
                    got += n;
                    if (total > 0 && got * 100 / total != last) {
                        last = got * 100 / total;
                        JSObject d = new JSObject();
                        d.put("part", last / 100.0);
                        notifyListeners("install", d);
                    }
                }
            }
        } finally {
            h.disconnect();
        }
    }

    /** the channel he turned down that a reminder needs (the alarm's first), or null: everything that is on can come */
    private static String turnedDown(Context c) {
        SharedPreferences sp = Contests.prefs(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (sp.getBoolean("on", true) && below(nm, AlarmReceiver.CHANNEL, NotificationManager.IMPORTANCE_DEFAULT)) return AlarmReceiver.CHANNEL;
        // made silent, a note still comes: only a blocked channel counts
        if ((sp.getBoolean("notif", true) || sp.getBoolean("morningOn", true)) && below(nm, AlarmReceiver.NOTES, NotificationManager.IMPORTANCE_MIN))
            return AlarmReceiver.NOTES;
        return null;
    }

    /** (a channel not made yet is not turned down) */
    private static boolean below(NotificationManager nm, String id, int importance) {
        NotificationChannel ch = nm.getNotificationChannel(id);
        return ch != null && ch.getImportance() < importance;
    }

    @PluginMethod
    public void allowFullScreen(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName())));
        }
        call.resolve(state());
    }

    private JSObject state() {
        Context c = getContext();
        SharedPreferences sp = Contests.prefs(c);
        JSONObject d = Contests.load(c);
        JSObject o = new JSObject();
        o.put("at", d.has("at") ? d.optLong("at") : JSONObject.NULL);
        JSONObject errors = d.optJSONObject("errors");
        o.put("errors", errors != null ? errors : new JSONObject());
        JSONArray list = d.optJSONArray("list");
        o.put("list", list != null ? list : new JSONArray());
        o.put("on", sp.getBoolean("on", true));
        o.put("off", new JSONArray(Contests.strings(sp, "off")));
        o.put("muted", new JSONArray(Contests.strings(sp, "muted")));
        o.put("ratedOnly", sp.getBoolean("ratedOnly", false));
        long lead = Contests.lead(c);
        o.put("lead", lead / Contests.MIN);
        o.put("snooze", Contests.snoozeFor(c) / Contests.MIN);
        o.put("ringFor", Contests.ringFor(c) / Contests.MIN);
        o.put("notif", sp.getBoolean("notif", true));
        o.put("morningOn", sp.getBoolean("morningOn", true));
        o.put("morning", Contests.choice(c, "morning", Contests.MORNINGS, Contests.MORNING_DEFAULT));
        o.put("heads", Contests.choice(c, "heads", Contests.HEADS, Contests.HEADS_DEFAULT));
        o.put("h12", !DateFormat.is24HourFormat(c));
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        JSObject perms = new JSObject();
        perms.put("notify", nm.areNotificationsEnabled() && turnedDown(c) == null);
        perms.put("fullScreen", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent());
        o.put("perms", perms);
        return o;
    }
}
