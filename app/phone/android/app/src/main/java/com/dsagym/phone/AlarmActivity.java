package com.dsagym.phone;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;

/** The alarm over the lock screen: what starts, when, and Snooze or Stop. The sound comes from the notification. */
public class AlarmActivity extends Activity {

    private JSONObject x;
    private boolean listening;
    private final BroadcastReceiver close = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            if (x != null && Contests.key(x).equals(i.getStringExtra("key"))) finish();
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            x = new JSONObject(getIntent().getStringExtra("contest"));
        } catch (Exception e) {
            finish();
            return;
        }
        setShowWhenLocked(true);
        setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_alarm);
        long start = x.optLong("start");
        ((TextView) findViewById(R.id.alarm_platform)).setText(Contests.platformName(x.optString("platform")));
        ((TextView) findViewById(R.id.alarm_name)).setText(x.optString("name"));
        ((TextView) findViewById(R.id.alarm_when)).setText(
            "Starts " + Contests.hhmm(this, start) + " · in " + Contests.span(start - System.currentTimeMillis()));
        ((TextView) findViewById(R.id.alarm_snooze)).setText("Snooze " + Contests.snoozeFor(this) / Contests.MIN + " min");
        findViewById(R.id.alarm_snooze).setOnClickListener((v) -> {
            Contests.snooze(this, x);
            AlarmReceiver.stop(this, x);
        });
        findViewById(R.id.alarm_stop).setOnClickListener((v) -> AlarmReceiver.stop(this, x));
        ContextCompat.registerReceiver(this, close, new IntentFilter(AlarmReceiver.CLOSE), ContextCompat.RECEIVER_NOT_EXPORTED);
        listening = true;
        // the notification goes quiet by itself after the chosen time (Contests.ringFor); so does this screen
        getWindow().getDecorView().postDelayed(this::finish, Contests.ringFor(this));
    }

    @Override
    protected void onDestroy() {
        if (listening) unregisterReceiver(close);
        super.onDestroy();
    }
}
