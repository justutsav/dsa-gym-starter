import ActivityKit
import AlarmKit
import AppIntents
import Foundation
import SwiftUI

/// Alarms of the system's own kind (iOS 26, AlarmKit): they sound in Silent mode and through a Focus, fill the locked
/// screen, and ring until answered. iOS holds them, so they ring with the app closed and after a restart.
@available(iOS 26.0, *)
enum RealAlarm {
    struct Meta: AlarmMetadata {}
    /// one alarm handed to iOS; `look` changes when the time or the words on it do
    private struct Held: Codable { var id: UUID; var at: Double; var look: String }

    static var allowed: Bool { AlarmManager.shared.authorizationState == .authorized }

    /// iOS's own question the first time; afterwards the answer given then
    static func ask() async -> Bool { (try? await AlarmManager.shared.requestAuthorization()) == .authorized }

    private static func held() -> [String: Held] {
        Contests.store.data(forKey: "alarms").flatMap { try? JSONDecoder().decode([String: Held].self, from: $0) } ?? [:]
    }

    /// One alarm per contest; those set before and no longer wanted go. Answers the contests iOS took no alarm for.
    static func book(_ wanted: [Contest], lead: Double) async -> [Contest] {
        guard allowed else { return wanted }
        let m = AlarmManager.shared
        let before = held()
        let there = Set(((try? m.alarms) ?? []).map(\.id))
        var after: [String: Held] = [:]
        var refused: [Contest] = []
        for c in wanted {
            let at = c.start - lead
            let look = "\(at)|\(title(c))|\(Contests.choice("snooze"))"
            if let h = before[c.key], h.look == look, there.contains(h.id) {
                after[c.key] = h
                continue
            }
            let id = UUID()
            if await set(c, id: id, at: at) { after[c.key] = Held(id: id, at: at, look: look) } else { refused.append(c) }
        }
        // an alarm whose time has come may be ringing right now: that one is his to stop
        for (k, h) in before where after[k]?.id != h.id && h.at > Contests.now { try? m.cancel(id: h.id) }
        if let d = try? JSONEncoder().encode(after) { Contests.store.set(d, forKey: "alarms") }
        Contests.log.notice("alarms set: \(after.count), refused: \(refused.count)")
        return refused
    }

    #if DEBUG
    /// The simulator test's alarm (Contests.test), not one of the booked ones. Asks for permission when iOS has not yet.
    static func ring(_ c: Contest, at: Double) async -> Bool {
        guard await ask() else { return false }
        let id = UUID()
        // iOS finds no App Intent of an app signed without a team, so a tap on
        // Snooze does nothing there. The action runs from here instead, 5 s into the ring.
        if ProcessInfo.processInfo.arguments.contains("-snooze-itself"), let d = try? JSONEncoder().encode(c) {
            Task {
                try? await Task.sleep(for: .milliseconds(at - Contests.now + 5000))
                _ = try? await SnoozeIntent(alarm: id.uuidString, contest: String(decoding: d, as: UTF8.self)).perform()
            }
        }
        return await set(c, id: id, at: at)
    }
    #endif

    private static func title(_ c: Contest) -> String { "\(c.name) · \(Contests.hhmm(c.start))" }

    static func set(_ c: Contest, id: UUID, at: Double) async -> Bool {
        let alert = AlarmPresentation.Alert(
            title: "\(title(c))",
            stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"), // iOS 26.0 needs it, later ones draw their own
            secondaryButton: AlarmButton(text: "Snooze \(Contests.choice("snooze")) min", textColor: .white, systemImageName: "zzz"),
            secondaryButtonBehavior: .custom) // .countdown would need a widget extension, one more thing to sign
        let data = (try? JSONEncoder().encode(c)).map { String(decoding: $0, as: UTF8.self) } ?? ""
        do {
            _ = try await AlarmManager.shared.schedule(id: id, configuration: .alarm(
                schedule: .fixed(Contests.date(at)),
                attributes: AlarmAttributes(presentation: AlarmPresentation(alert: alert), metadata: Meta(), tintColor: Color(red: 0.25, green: 0.57, blue: 0.91)),
                secondaryIntent: SnoozeIntent(alarm: id.uuidString, contest: data)))
            return true
        } catch {
            Contests.log.error("alarm refused: \(String(describing: error), privacy: .public)")
            return false
        }
    }
}

/// The alarm's Snooze button: ends this ring and sets a new alarm. Runs without opening the app.
@available(iOS 26.0, *)
struct SnoozeIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Snooze a contest alarm"
    static var isDiscoverable = false
    static var openAppWhenRun = false

    @Parameter(title: "Alarm") var alarm: String
    @Parameter(title: "Contest") var contest: String

    init() {}
    init(alarm: String, contest: String) {
        self.alarm = alarm
        self.contest = contest
    }

    func perform() async throws -> some IntentResult {
        // quiet first: nothing after this may keep it ringing
        do {
            if let id = UUID(uuidString: alarm) { try AlarmManager.shared.stop(id: id) }
        } catch {
            Contests.log.error("snooze: the ring did not stop: \(String(describing: error), privacy: .public)")
        }
        if let c = try? JSONDecoder().decode(Contest.self, from: Data(contest.utf8)) {
            let at = Contests.now + Double(Contests.choice("snooze")) * Contests.min
            let set = await RealAlarm.set(c, id: UUID(), at: at)
            Contests.log.notice("snoozed \(c.key, privacy: .public) to \(Contests.hhmm(at), privacy: .public): \(set)")
        }
        return .result()
    }
}
