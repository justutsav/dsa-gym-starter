import Foundation
import UserNotifications
import os

struct Contest: Codable {
    var platform: String
    var id: String
    var name: String
    var start: Double // ms, as the web page has it
    var minutes: Int
    var url: String
    var rated: Bool?

    var key: String { "\(platform):\(id)" }
    var json: [String: Any] {
        ["platform": platform, "id": id, "name": name, "start": start, "minutes": minutes, "url": url, "rated": rated.map { $0 as Any } ?? NSNull()]
    }
}

/// What the last read left. `at` is nil before the first.
struct Stored: Codable {
    var at: Double?
    var errors: [String: String] = [:]
    var list: [Contest] = []
}

/// The contests and their reminders, the iPhone's version of Android's Contests.java: the phone reads the platforms'
/// public lists itself (no laptop, no server, no login). The readers follow app/shared/contests.ts: change all together.
///
/// Unlike Android, iOS runs no code of ours at a chosen time. So everything is handed to the system ahead: the alarms
/// (RealAlarm.swift, iOS 26), and as notifications the one before each contest and a morning list per day.
enum Contests {
    static let log = Logger(subsystem: "com.dsagym.phone", category: "contests")
    static let min = 60_000.0
    static let platforms = ["codeforces", "leetcode", "codechef", "hackerrank"]
    /// the choices of the page's settings sheet (phone/src/alarms.ts); any other value is ignored
    static let allowed: [String: [Int]] = [
        "lead": [5, 10, 15, 30, 60], "snooze": [5, 10, 15], "ringFor": [1, 5, 10], "morning": [7, 8, 9], "heads": [15, 30, 60, 120],
    ]
    private static let defaults = ["lead": 15, "snooze": 5, "ringFor": 10, "morning": 8, "heads": 60]
    /// iOS keeps the soonest 64 notifications of an app and drops the rest: room is left for a test
    private static let maxNotes = 60
    private static let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1"

    static var store: UserDefaults { _ = moved; return .standard }
    /// What v0.1.5's settings become, as in Android's Moved.java: one style for both became two reminders, each with its
    /// own switch. A number that is not allowed any more (0 = off) is its default again (`choice`).
    private static let moved: Void = {
        let d = UserDefaults.standard
        if d.object(forKey: "notif") != nil { return }
        let on = d.object(forKey: "on") as? Bool ?? true
        if d.string(forKey: "style") == "notify" {
            let lead = d.object(forKey: "lead") as? Int ?? 15
            d.set(allowed["heads"]!.first { $0 >= lead } ?? 60, forKey: "heads")
            d.set(false, forKey: "on")
            d.set(on, forKey: "notif")
        } else {
            d.set((d.object(forKey: "heads") as? Int).map { $0 > 0 } ?? on, forKey: "notif")
        }
        d.set((d.object(forKey: "morning") as? Int) != 0, forKey: "morningOn")
        d.removeObject(forKey: "style")
    }()
    static var now: Double { Date().timeIntervalSince1970 * 1000 }

    // ---- his choices ----

    /// a stored choice, or its default when unset or not one of the allowed values
    static func choice(_ name: String) -> Int {
        let v = store.object(forKey: name) as? Int
        return v.flatMap { allowed[name]!.contains($0) ? $0 : nil } ?? defaults[name]!
    }
    static var on: Bool { store.object(forKey: "on") as? Bool ?? true }
    static var ratedOnly: Bool { store.bool(forKey: "ratedOnly") }
    static var notif: Bool { store.bool(forKey: "notif") }
    static var morningOn: Bool { store.bool(forKey: "morningOn") }
    static var off: [String] { store.stringArray(forKey: "off") ?? [] }
    static var muted: [String] { store.stringArray(forKey: "muted") ?? [] }
    static var lead: Double { Double(choice("lead")) * min }

    static func load() -> Stored {
        store.data(forKey: "data").flatMap { try? JSONDecoder().decode(Stored.self, from: $0) } ?? Stored()
    }

    // ---- words, as the web page says them ----

    static func platformName(_ id: String) -> String {
        ["codeforces": "Codeforces", "leetcode": "LeetCode", "codechef": "CodeChef", "hackerrank": "HackerRank"][id] ?? "DSA Gym"
    }
    static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
    /// the iPhone's clock setting: 8:00 PM, not 20:00
    static var h12: Bool { DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current)?.contains("a") ?? false }
    static func hhmm(_ ms: Double) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = h12 ? "h:mm a" : "HH:mm"
        return f.string(from: date(ms))
    }
    static func startsLine(_ c: Contest) -> String { "\(platformName(c.platform)) · starts \(hhmm(c.start))" }

    // ---- reading the lists ----

    /// Reads every list. A platform that fails keeps the contests it gave before and says why. Then books the reminders.
    static func refresh() async {
        let old = load().list
        var all: [Contest] = []
        var errors: [String: String] = [:]
        await withTaskGroup(of: (String, Result<[Contest], Error>).self) { group in
            for p in platforms {
                group.addTask {
                    do { return (p, .success(try await read(p))) } catch { return (p, .failure(error)) }
                }
            }
            for await (p, got) in group {
                switch got {
                case .success(let list): all += list
                case .failure(let e):
                    errors[p] = (e as? URLError)?.code == .notConnectedToInternet ? "no internet" : String(e.localizedDescription.prefix(120))
                    all += old.filter { $0.platform == p }
                }
            }
        }
        all.removeAll { $0.start + Double($0.minutes) * min <= now }
        all.sort { ($0.start, $0.name) < ($1.start, $1.name) }
        if let d = try? JSONEncoder().encode(Stored(at: now, errors: errors, list: all)) { store.set(d, forKey: "data") }
        log.notice("read \(all.count) contests, errors \(errors.description, privacy: .public)")
        await book()
    }

    private struct Bad: LocalizedError {
        let errorDescription: String?
        init(_ s: String) { errorDescription = s }
    }

    private static let web: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 20
        c.timeoutIntervalForResource = 25 // a background read gets about 30 s from iOS
        return URLSession(configuration: c)
    }()

    /// GET, or POST of JSON (LeetCode's GraphQL) when body is given
    private static func get(_ url: String, body: String? = nil) async throws -> [String: Any] {
        var r = URLRequest(url: URL(string: url)!)
        r.setValue(ua, forHTTPHeaderField: "User-Agent")
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            r.httpMethod = "POST"
            r.httpBody = Data(body.utf8)
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.setValue("https://leetcode.com/contest/", forHTTPHeaderField: "Referer")
        }
        let (data, res) = try await web.data(for: r)
        let code = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard code / 100 == 2 else { throw Bad("HTTP \(code)") }
        guard let j = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Bad("not the expected list") }
        return j
    }

    private static func rows(_ v: Any?) throws -> [[String: Any]] {
        guard let a = v as? [[String: Any]] else { throw Bad("not the expected list") }
        return a
    }

    private static func contest(_ p: String, _ id: String, _ name: String, _ start: Double, _ minutes: Double, _ url: String, rated: Bool? = nil) -> Contest {
        Contest(platform: p, id: id, name: name, start: start, minutes: Int(minutes.rounded()), url: url, rated: Rated.of(p, name, hackerrank: rated))
    }

    private static func read(_ p: String) async throws -> [Contest] {
        func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }
        switch p {
        case "codeforces":
            return try rows(try await get("https://codeforces.com/api/contest.list?gym=false")["result"]).compactMap { c in
                guard let phase = c["phase"] as? String, phase == "BEFORE" || phase == "CODING", let start = num(c["startTimeSeconds"]),
                      let id = (c["id"] as? NSNumber)?.intValue, let name = c["name"] as? String else { return nil }
                return contest(p, "\(id)", name, start * 1000, (num(c["durationSeconds"]) ?? 0) / 60, "https://codeforces.com/contests/\(id)")
            }
        case "leetcode":
            let j = try await get("https://leetcode.com/graphql", body: #"{"query":"{ topTwoContests { title titleSlug startTime duration } }"}"#)
            return try rows((j["data"] as? [String: Any])?["topTwoContests"]).compactMap { c in
                guard let slug = c["titleSlug"] as? String, let name = c["title"] as? String, let start = num(c["startTime"]) else { return nil }
                return contest(p, slug, name, start * 1000, (num(c["duration"]) ?? 0) / 60, "https://leetcode.com/contest/\(slug)")
            }
        case "codechef":
            let j = try await get("https://www.codechef.com/api/list/contests/all?sort_by=START&sorting_order=asc&offset=0&mode=all")
            guard j["future_contests"] != nil else { throw Bad("not the expected list") }
            let iso = ISO8601DateFormatter()
            return ["present_contests", "future_contests"].flatMap { j[$0] as? [[String: Any]] ?? [] }.compactMap { c in
                guard let code = c["contest_code"] as? String, let name = c["contest_name"] as? String,
                      let start = (c["contest_start_date_iso"] as? String).flatMap({ iso.date(from: $0) }) else { return nil }
                let minutes = Double("\(c["contest_duration"] ?? "")".trimmingCharacters(in: .whitespaces)) ?? 0
                return contest(p, code, name, start.timeIntervalSince1970 * 1000, minutes, "https://www.codechef.com/\(code)")
            }
        default: // hackerrank
            return try rows(try await get("https://www.hackerrank.com/rest/contests/upcoming?limit=30")["models"]).compactMap { c in
                guard let s = num(c["epoch_starttime"]), s > 0, (c["ended"] as? Bool) != true,
                      let slug = c["slug"] as? String, let name = c["name"] as? String else { return nil }
                return contest(p, slug, name, s * 1000, ((num(c["epoch_endtime"]) ?? s) - s) / 60, "https://www.hackerrank.com/contests/\(slug)", rated: c["rated"] as? Bool)
            }
        }
    }

    // ---- what rings ----

    /// The contests he follows, soonest first, not started yet: platform on, rated when "Rated only" is on, bell on.
    static func followed() -> [Contest] {
        let (off, muted, ratedOnly, t) = (off, muted, ratedOnly, now)
        // unknown counts as not rated, as on the laptop's Contests page
        return load().list.filter { !off.contains($0.platform) && !muted.contains($0.key) && $0.start > t && (!ratedOnly || $0.rated == true) }
    }

    /// The contests that ring, soonest first: alarms on, followed, alarm time still ahead.
    static func wanted() -> [Contest] {
        let (lead, t) = (lead, now)
        return on ? followed().filter { $0.start - lead > t } : []
    }

    private static let queue = Queue()
    /// Makes what the system holds match the list and his choices. One at a time: the page, a read and iOS can all ask.
    static func book() async { await queue.run { await bookNow() } }

    private static func bookNow() async {
        let lead = lead
        var asNotes = wanted() // those that ring as a notification
        if #available(iOS 26.0, *) {
            // an alarm iOS did not take (not allowed, too many) still comes, as a notification
            asNotes = await RealAlarm.book(asNotes, lead: lead)
        }
        var notes: [(at: Double, id: String, content: UNMutableNotificationContent)] = asNotes.map { ($0.start - lead, "ring/\($0.key)", note($0)) }
        let t = now
        let heads = Double(choice("heads")) * min
        if notif {
            for c in followed() where c.start - heads > t { notes.append((c.start - heads, "heads/\(c.key)", note(c))) }
        }
        notes += mornings()
        notes.sort { $0.at < $1.at }
        let center = UNUserNotificationCenter.current()
        let kept = notes.prefix(maxNotes)
        for n in kept {
            let at = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date(n.at))
            do {
                try await center.add(UNNotificationRequest(identifier: n.id, content: n.content, trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: false)))
            } catch {
                log.error("notification refused: \(error.localizedDescription, privacy: .public)")
            }
        }
        let ids = Set(kept.map(\.id))
        let stale = await center.pendingNotificationRequests().map(\.identifier).filter { $0 != "test" && !ids.contains($0) }
        center.removePendingNotificationRequests(withIdentifiers: stale)
        log.notice("notifications set: \(ids.count)")
    }

    /// a notification about one contest; a tap opens its page (ContestAlarmsPlugin.didReceive)
    static func note(_ c: Contest) -> UNMutableNotificationContent {
        let n = UNMutableNotificationContent()
        n.title = c.name
        n.body = startsLine(c)
        n.sound = .default
        n.userInfo = ["url": c.url]
        return n
    }

    /// The morning list, one notification for each day that has a contest he follows, written now with what is known now
    private static func mornings() -> [(at: Double, id: String, content: UNMutableNotificationContent)] {
        if !morningOn { return [] }
        let hour = choice("morning")
        let cal = Calendar.current
        return Dictionary(grouping: followed()) { cal.startOfDay(for: date($0.start)) }.compactMap { day, list in
            guard let at = cal.date(bySettingHour: hour, minute: 0, second: 0, of: day), at > Date() else { return nil }
            // one that starts before the list comes out is not news
            let list = list.filter { date($0.start) > at }.sorted { $0.start < $1.start }
            if list.isEmpty { return nil }
            let n = UNMutableNotificationContent()
            n.title = list.count == 1 ? "1 contest today" : "\(list.count) contests today"
            n.body = list.map { "\(hhmm($0.start))  \($0.name)" }.joined(separator: "\n")
            n.sound = .default
            return (at.timeIntervalSince1970 * 1000, "morning/\(Int(day.timeIntervalSince1970))", n)
        }
    }

    #if DEBUG
    /// The simulator test (AlarmTests.swift, launch argument -ring-test): a made-up contest in 10 s, as an alarm when alarms
    /// are on, else as a notification.
    static func test() async {
        let at = now + 10_000
        let c = Contest(platform: "test", id: "test", name: "Test alarm", start: at + lead, minutes: 0, url: "", rated: nil)
        if #available(iOS 26.0, *), on, await RealAlarm.ring(c, at: at) { return }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "test", content: note(c), trigger: trigger))
    }
    #endif
}

/// Runs jobs one after the other, in the order asked
private actor Queue {
    private var last: Task<Void, Never>?
    func run(_ job: @escaping @Sendable () async -> Void) async {
        let before = last
        let t = Task { await before?.value; await job() }
        last = t
        await t.value
    }
}
