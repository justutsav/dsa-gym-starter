package com.dsagym.phone;

/**
 * Self-check of Moved.java: the nine rows of the v0.1.5 -> v0.1.6 table (docs/superpowers/plans/2026-12-16-phone-ui.md,
 * Task 3). Run from phone/:
 *   javac -d <new scratch dir> android/app/src/main/java/com/dsagym/phone/Moved.java test/MovedCheck.java
 *   java -cp <that dir> com.dsagym.phone.MovedCheck
 */
public class MovedCheck {
    private static int failed = 0;

    private static void is(boolean on, String style, int lead, Integer heads, boolean alarm, boolean notif, int headsWant) {
        Moved m = Moved.of(on, style, lead, heads);
        boolean ok = m.alarm == alarm && m.notif == notif && m.heads == headsWant;
        if (!ok) failed++;
        System.out.println((ok ? "PASS " : "FAIL ") + "on=" + on + " " + style + " lead=" + lead + " heads=" + heads
            + " -> alarm=" + m.alarm + " notif=" + m.notif + " heads=" + m.heads
            + (ok ? "" : " (want " + alarm + ", " + notif + ", " + headsWant + ")"));
    }

    public static void main(String[] args) {
        is(true, "alarm", 15, null, true, true, 60);
        is(true, "alarm", 15, 0, true, false, 60);
        is(true, "alarm", 15, 30, true, true, 30);
        is(false, "alarm", 15, null, false, false, 60);
        is(false, "alarm", 15, 120, false, true, 120);
        is(true, "notify", 5, null, false, true, 15);
        is(true, "notify", 30, 120, false, true, 30);
        is(true, "notify", 60, 0, false, true, 60);
        is(false, "notify", 15, null, false, false, 15);
        System.out.println(failed == 0 ? "all checks passed" : failed + " check(s) FAILED");
        System.exit(failed == 0 ? 0 : 1);
    }
}
