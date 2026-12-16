package com.dsagym.phone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.util.Log;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import org.json.JSONObject;

/**
 * Rings: an alarm-category notification on its own channel, with the alarm sound on the alarm stream (so it sounds in
 * silent mode too) repeating until he answers (FLAG_INSISTENT). A locked phone shows AlarmActivity full screen; a phone
 * in use shows it as a heads-up notification with Snooze and Stop. A tap on it opens the contest page and ends the ring.
 */
public class AlarmReceiver extends BroadcastReceiver {

    static final String RING = "com.dsagym.phone.RING";
    static final String SNOOZE = "com.dsagym.phone.SNOOZE";
    static final String STOP = "com.dsagym.phone.STOP";
    /** tells an open alarm screen that its alarm was answered (or it went quiet) */
    static final String CLOSE = "com.dsagym.phone.CLOSE";
    /** a channel's sound cannot change once made: a different sound needs a new id */
    static final String CHANNEL = "contest-alarm-1";
    /** the morning list and the heads-up (Contests.notes) */
    static final String NOTE = "com.dsagym.phone.NOTE";
    /** the heads-ups and the morning list: the default notification sound, never the alarm channel */
    static final String NOTES = "contest-notes-1";
    private static final int MORNING_ID = 7201;

    @Override
    public void onReceive(Context c, Intent i) {
        if (NOTE.equals(i.getAction())) {
            note(c, i);
            return;
        }
        JSONObject x;
        try {
            x = new JSONObject(i.getStringExtra("contest"));
        } catch (Exception e) {
            return;
        }
        String a = String.valueOf(i.getAction());
        if (a.equals(RING)) ring(c, x);
        else if (a.equals(SNOOZE)) {
            Contests.snooze(c, x);
            stop(c, x);
        } else if (a.equals(STOP)) stop(c, x);
    }

    static void channel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Contest alarms", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Rings before a contest starts");
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        ch.setSound(sound, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 700, 500, 700 });
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.setBypassDnd(true);
        nm.createNotificationChannel(ch);
    }

    /** made on every call: Android then takes the new words (the importance he set stays) */
    static void notesChannel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(NOTES, "Contest reminders", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("The notification before each contest, and the morning list");
        nm.createNotificationChannel(ch);
    }

    /** a tap opens the contest page (or the app, for a contest with no page) */
    private static PendingIntent opener(Context c, String url, int code) {
        Intent open = url.isEmpty() ? new Intent(c, MainActivity.class) : new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, code, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** "Platform · starts 20:00", or "8:00 PM" on a 12-hour phone */
    private static String startsLine(Context c, JSONObject x) {
        return Contests.platformName(x.optString("platform")) + " · starts " + Contests.hhmm(c, x.optLong("start"));
    }

    static void ring(Context c, JSONObject x) {
        channel(c);
        String key = Contests.key(x);
        long start = x.optLong("start");
        String url = x.optString("url");
        long ringFor = Contests.ringFor(c);
        Intent full = new Intent(c, AlarmActivity.class).setData(Uri.parse("dsagym://ring/" + Uri.encode(key)))
            .putExtra("contest", x.toString()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent fullScreen = PendingIntent.getActivity(c, 0, full, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent tap = opener(c, url, 0);
        Notification n = new Notification.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setColor(0xFFF4F1EA)
            .setContentTitle(x.optString("name"))
            .setContentText(startsLine(c, x))
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setFullScreenIntent(fullScreen, true)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setOngoing(true)
            .setTimeoutAfter(ringFor)
            .setWhen(start)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .addAction(new Notification.Action.Builder((Icon) null, "Snooze " + Contests.snoozeFor(c) / Contests.MIN + " min", act(c, SNOOZE, x)).build())
            .addAction(new Notification.Action.Builder((Icon) null, "Stop", act(c, STOP, x)).build())
            .build();
        n.flags |= Notification.FLAG_INSISTENT;
        c.getSystemService(NotificationManager.class).notify(key.hashCode(), n);
        Log.i(Contests.TAG, "ringing " + key);
    }

    /** The morning list (today's followed contests, nothing on a day without one) or a heads-up; then book the next. */
    private static void note(Context c, Intent i) {
        notesChannel(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        String what = i.getData() == null ? "" : String.valueOf(i.getData().getLastPathSegment());
        if (what.equals("morning")) {
            Calendar end = Calendar.getInstance();
            end.add(Calendar.DAY_OF_MONTH, 1);
            end.set(Calendar.HOUR_OF_DAY, 0);
            end.set(Calendar.MINUTE, 0);
            end.set(Calendar.SECOND, 0);
            end.set(Calendar.MILLISECOND, 0);
            List<JSONObject> today = new ArrayList<>();
            for (JSONObject x : Contests.followed(c)) if (x.optLong("start") < end.getTimeInMillis()) today.add(x);
            if (!today.isEmpty()) {
                Notification.InboxStyle lines = new Notification.InboxStyle();
                StringBuilder one = new StringBuilder();
                for (JSONObject x : today) {
                    String line = Contests.hhmm(c, x.optLong("start")) + "  " + x.optString("name");
                    lines.addLine(line);
                    if (one.length() > 0) one.append(" · ");
                    one.append(line);
                }
                String title = today.size() == 1 ? "1 contest today" : today.size() + " contests today";
                nm.notify(MORNING_ID, new Notification.Builder(c, NOTES)
                    .setSmallIcon(R.drawable.ic_stat_alarm)
                    .setColor(0xFFF4F1EA)
                    .setContentTitle(title)
                    .setContentText(one.toString())
                    .setStyle(lines.setBigContentTitle(title))
                    .setCategory(Notification.CATEGORY_REMINDER)
                    .setContentIntent(Contests.openApp(c))
                    .setAutoCancel(true)
                    .build());
            }
            Log.i(Contests.TAG, "morning list: " + today.size());
        } else if (what.startsWith("heads/")) {
            try {
                JSONObject x = new JSONObject(i.getStringExtra("contest"));
                long start = x.optLong("start");
                nm.notify(("heads/" + Contests.key(x)).hashCode(), new Notification.Builder(c, NOTES)
                    .setSmallIcon(R.drawable.ic_stat_alarm)
                    .setColor(0xFFF4F1EA)
                    .setContentTitle(x.optString("name"))
                    .setContentText(startsLine(c, x) + " · in " + Contests.span(start - System.currentTimeMillis()))
                    .setCategory(Notification.CATEGORY_REMINDER)
                    .setContentIntent(opener(c, x.optString("url"), 1))
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(true)
                    .setTimeoutAfter(Math.max(1, start - System.currentTimeMillis()))
                    .build());
                Log.i(Contests.TAG, "heads-up " + Contests.key(x));
            } catch (Exception e) {
                Log.e(Contests.TAG, "heads-up without a contest", e);
            }
        }
        Contests.schedule(c); // books the next morning and drops what has passed
    }

    private static PendingIntent act(Context c, String action, JSONObject x) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction(action).setData(Uri.parse("dsagym://act/" + Uri.encode(Contests.key(x))))
            .putExtra("contest", x.toString());
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void stop(Context c, JSONObject x) {
        String key = Contests.key(x);
        c.getSystemService(NotificationManager.class).cancel(key.hashCode());
        c.sendBroadcast(new Intent(CLOSE).setPackage(c.getPackageName()).putExtra("key", key));
        Log.i(Contests.TAG, "answered " + key);
    }
}
