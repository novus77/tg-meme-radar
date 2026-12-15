import Foundation
import Darwin

typealias Object = [String: Any]
extension Dictionary where Key == String, Value == Any {
    func obj(_ name: String) -> Object { self[name] as? Object ?? [:] }
    func str(_ name: String) -> String { self[name] as? String ?? "" }
    func int(_ name: String) -> Int { (self[name] as? NSNumber)?.intValue ?? 0 }
    func bool(_ name: String) -> Bool { self[name] as? Bool == true }
    var kind: String { str("@type") }
}

final class Telegram {
    typealias Create = @convention(c) () -> Int32
    typealias Call = @convention(c) (UnsafePointer<CChar>) -> UnsafePointer<CChar>?
    typealias Send = @convention(c) (Int32, UnsafePointer<CChar>) -> Void
    typealias Receive = @convention(c) (Double) -> UnsafePointer<CChar>?
    let sendJSON: Send
    let receiveJSON: Receive
    let client: Int32

    init?() {
        guard let url = Bundle.main.privateFrameworksURL?.appendingPathComponent("libtdjson.1.8.66.dylib"),
              let library = dlopen(url.path, RTLD_NOW | RTLD_LOCAL),
              let execute = dlsym(library, "td_execute"), let create = dlsym(library, "td_create_client_id"),
              let send = dlsym(library, "td_send"), let receive = dlsym(library, "td_receive") else { return nil }
        _ = unsafeBitCast(execute, to: Call.self)(#"{"@type":"setLogVerbosityLevel","new_verbosity_level":0}"#)
        client = unsafeBitCast(create, to: Create.self)()
        sendJSON = unsafeBitCast(send, to: Send.self)
        receiveJSON = unsafeBitCast(receive, to: Receive.self)
    }
    func send(_ kind: String, _ fields: Object = [:], tag: String? = nil) {
        let request = fields.merging(["@type":kind, "@extra":tag ?? kind]) { _, b in b }
        guard let data = try? JSONSerialization.data(withJSONObject: request) else { return }
        String(decoding: data, as: UTF8.self).withCString { sendJSON(client, $0) }
    }
    func read(_ seconds: Double = 0) -> Object? {
        guard let bytes = receiveJSON(seconds) else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: strlen(bytes)))) as? Object
    }
}

struct Key: Hashable {
    let group: Int
    let message: Int
}
struct Entry {
    let date: Int
    var tokens: Set<String>
    var live: Bool
    var history: Bool
}
struct Database {
    var rows = [Key: Entry]()
    var withdrawn = Set<Key>()
    static let pattern = try! NSRegularExpression(pattern: #"(?<![A-Za-z0-9])(0[xX][0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![A-Za-z0-9])"#)
    static let alphabet = Array("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".utf8)
    static func validSize(_ address: String) -> Bool {
        var bytes = [Int]()
        for character in address.utf8 {
            guard var carry = alphabet.firstIndex(of: character) else { return false }
            for i in bytes.indices {
                carry += bytes[i] * 58
                bytes[i] = carry % 256
                carry /= 256
            }
            while carry > 0 { bytes.append(carry % 256); carry /= 256 }
        }
        return address.prefix(while: { $0 == "1" }).count + bytes.count == 32
    }
    static func candidates(_ content: Object) -> Set<String> {
        let text = content.obj(content.kind == "messageText" ? "text" : "caption")
        let links = (text["entities"] as? [Object] ?? []).map { $0.obj("type").str("url") }
        let value = ([text.str("text")] + links).joined(separator:" ") as NSString
        let matches = pattern.matches(in: value as String, range: NSRange(location:0,length:value.length))
        return Set(matches.compactMap { match in
            let raw = value.substring(with:match.range)
            if raw.lowercased().hasPrefix("0x") { return raw.lowercased() }
            return validSize(raw) ? raw : nil
        })
    }
    mutating func accept(_ m: Object, since: Int, live: Bool) {
        let key = Key(group:m.int("chat_id"),message:m.int("id"))
        guard m.int("date") >= since, key.message != 0, !withdrawn.contains(key) else { return }
        guard !m.bool("is_outgoing"), !m.bool("is_channel_post"), !m.bool("has_protected_content"),
              (m["can_be_saved"] as? Bool) != false, m.int("auto_delete_in") == 0,
              m.obj("self_destruct_type").isEmpty else { return }
        if var previous = rows[key] {
            previous.live = previous.live || live
            previous.history = previous.history || !live
            rows[key] = previous
            return
        }
        rows[key] = Entry(date:m.int("date"),tokens:Self.candidates(m.obj("content")),live:live,history:!live)
    }
    mutating func update(_ event: Object) {
        let group = event.int("chat_id")
        if event.kind == "updateMessageContent" {
            let key = Key(group:group,message:event.int("message_id"))
            rows[key]?.tokens = Self.candidates(event.obj("new_content"))
        }
        if event.kind == "updateDeleteMessages" && !event.bool("from_cache") {
            for id in event["message_ids"] as? [Int] ?? [] {
                let key = Key(group:group,message:id)
                rows.removeValue(forKey:key)
                withdrawn.insert(key)
            }
        }
    }
    func count(_ now: Int, minutes: Int) -> [String:Int] {
        var result = [String:Int]()
        for row in rows.values where row.date > now-minutes*60 && row.date <= now {
            for token in row.tokens { result[token, default:0] += 1 }
        }
        return result
    }
}
