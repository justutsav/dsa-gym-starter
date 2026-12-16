package com.dsagym.phone;

/**
 * What v0.1.5's settings become in v0.1.6 (Contests.prefs moves them once): the alarm, the heads-up's switch and its
 * minutes. No Android here, so phone/test/MovedCheck.java runs it with plain javac + java.
 */
final class Moved {

    final boolean alarm, notif;
    final int heads;

    private Moved(boolean alarm, boolean notif, int heads) {
        this.alarm = alarm;
        this.notif = notif;
        this.heads = heads;
    }

    /** heads: v0.1.5's minutes before the start, null = never chosen; style: "alarm" or "notify" */
    static Moved of(boolean on, String style, int lead, Integer heads) {
        // "notify" was one reminder lead minutes before the start: the heads-up now (its choices start at 15)
        if ("notify".equals(style)) return new Moved(false, on, Math.max(15, lead));
        if (heads == null) return new Moved(on, on, 60);
        // 0 meant no heads-up: switch it off and keep the default minutes
        return heads == 0 ? new Moved(on, false, 60) : new Moved(on, true, heads);
    }
}
