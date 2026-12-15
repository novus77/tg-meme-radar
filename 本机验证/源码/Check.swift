import SwiftUI
import CoreImage

final class Check: ObservableObject {
    enum Stage: String { case setup, connecting, scan, password, groups, running, finishing, closed }
    @Published var stage = Stage.setup
    @Published var status = ""
    @Published var network = ""
    @Published var qr: NSImage?
    @Published var names = [Int:String]()
    @Published var selected = Set<Int>()
    @Published var progress = [Int:String]()
    @Published var interval = 20
    @Published var now = Int(Date().timeIntervalSince1970)
    @Published var stats = [Int:[Int]]()
    @Published var counts = [[String:Int]]()
    @Published var initialized = false
    let td = Telegram()
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("RadarCheck-"+UUID().uuidString)
    let report = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("进度.json")
    var lastReport = Data()
    var db = Database()
    var started = 0
    var generation = 0
    var ready = false
    var timer: Timer?
    var lastAuth = ""
    var pending = Set<Int>()
    var next = [Int:Int]()
    var protectedChats = Set<Int>()

    func run() {
        guard let td else { status = "未能加载 TDLib，请检查应用包。"; return }
        td.send("getAuthorizationState")
        timer = Timer.scheduledTimer(withTimeInterval:0.08,repeats:true) { [weak self] _ in self?.pump() }
    }
    func pump() {
        for _ in 0..<200 {
            guard let event = td?.read() else { break }
            process(event)
        }
        let t = Int(Date().timeIntervalSince1970)
        if now == t { return }
        now = t
        if stage == .running {
            if t % 60 == 0 { db.rows = db.rows.filter { $0.value.date > t-86400 } }
            summarize()
            if let group = next.keys.first, let cursor = next.removeValue(forKey:group) {
                fetch(group, cursor)
            }
        }
        save()
    }
    func save() {
        let results = selected.sorted().map { id -> Object in
            ["history":stats[id]?.first ?? 0,"live":stats[id]?.last ?? 0,"coverage":progress[id] ?? ""]
        }
        let snapshot: Object = ["stage":stage.rawValue,"initialized":initialized,"connection":network,"availableGroups":names.count,"groups":results,"tokens15":counts.first?.count ?? 0,"tokens30":counts.dropFirst().first?.count ?? 0,"notice":status]
        guard let data = try? JSONSerialization.data(withJSONObject:snapshot,options:[.sortedKeys]), data != lastReport else { return }
        try? data.write(to:report, options:.atomic)
        lastReport = data
    }
    func initialize(_ id: Int, hash: String) {
        guard initialized && stage == .setup else { return }
        do {
            try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        } catch { status = "无法创建临时数据目录"; return }
        let key = Data((UUID().uuidString+UUID().uuidString).utf8).base64EncodedString()
        status = ""
        stage = .connecting
        td?.send("setTdlibParameters",[
            "database_directory":dir.path,"files_directory":dir.path,
            "database_encryption_key":key,"use_file_database":false,"use_chat_info_database":false,
            "use_message_database":false,"use_secret_chats":false,"api_id":id,"api_hash":hash,
            "system_language_code":"zh-Hans","device_model":"Mac · 群聊验证","system_version":ProcessInfo.processInfo.operatingSystemVersionString,
            "application_version":"0.1.0"
        ])
    }
    func qrLogin() {
        stage = .connecting
        status = ""
        td?.send("requestQrCodeAuthentication",["other_user_ids":[]])
    }
    func authorize(_ a:Object) {
        let auth = a.kind
        if auth == lastAuth && auth != "authorizationStateWaitOtherDeviceConfirmation" { return }
        lastAuth = auth
        qr = nil
        if stage == .finishing && auth != "authorizationStateClosed" { return }
        switch auth {
        case "authorizationStateWaitTdlibParameters":
            initialized = true
        case "authorizationStateWaitPhoneNumber": qrLogin()
        case "authorizationStateWaitOtherDeviceConfirmation":
            guard let filter = CIFilter(name:"CIQRCodeGenerator") else { return }
            filter.setValue(Data(a.str("link").utf8),forKey:"inputMessage")
            if let pixels = filter.outputImage?.transformed(by:CGAffineTransform(scaleX:7,y:7)),
               let image = CIContext().createCGImage(pixels, from:pixels.extent) {
                qr = NSImage(cgImage:image,size:NSSize(width:250,height:250))
                stage = .scan
            }
        case "authorizationStateWaitPassword": stage = .password
        case "authorizationStateReady":
            ready = true
            stage = .groups
            status = ""
            load("Main")
            load("Archive")
        case "authorizationStateLoggingOut", "authorizationStateClosing": stage = .finishing
        case "authorizationStateClosed":
            ready = false
            stage = .closed
            timer?.invalidate()
            save()
            try? FileManager.default.removeItem(at:dir)
            NSApp.terminate(nil)
        default: status = "本次登录需要额外验证，请先在官方客户端确认。"
        }
    }
    func load(_ list:String) {
        td?.send("loadChats",["chat_list":["@type":"chatList"+list],"limit":100],tag:"list:"+list)
    }
    func start() {
        guard stage == .groups, (1...2).contains(selected.count) else { return }
        db = Database()
        generation += 1
        started = Int(Date().timeIntervalSince1970)
        status = ""
        stage = .running
        for g in selected { fetch(g,0) }
        summarize()
        save()
    }
    func stop() {
        generation += 1
        db = Database()
        progress = [:]
        next = [:]
        pending = []
        counts = []
        stats = [:]
        stage = .groups
        status = ""
        save()
    }
    func fetch(_ group:Int,_ cursor:Int) {
        guard stage == .running,selected.contains(group) else { return }
        pending.insert(group)
        progress[group] = "回查中"
        let token = "history:\(generation):\(group):\(cursor)"
        td?.send("getChatHistory",["chat_id":group,"from_message_id":cursor,"offset":0,"limit":100,"only_local":false],tag:token)
    }
    func page(_ value:Object, _ tag:String) {
        let parts = tag.split(separator:":")
        guard stage == .running, parts.count == 4, Int(parts[1]) == generation,let g = Int(parts[2]), selected.contains(g) else { return }
        let batch = value["messages"] as? [Object] ?? []
        let cutoff = started-86400
        if value.kind == "error" {
            progress[g] = "回查中断 · \(value.int("code"))"
        } else {
            for m in batch where m.int("chat_id") == g { db.accept(m,since:cutoff,live:false) }
            if let last = batch.last, last.int("date") <= cutoff {
                progress[g] = "已回查至 24 小时前"
            } else if let last = batch.last, last.int("id") != Int(parts[3]) {
                next[g] = last.int("id")
                return
            } else {
                progress[g] = "已到可见历史起点"
            }
        }
        pending.remove(g)
    }
    func summarize() {
        stats = Dictionary(uniqueKeysWithValues:selected.map { g in
            let rows = db.rows.filter { $0.key.group == g }.values
            return (g,[rows.filter { $0.history && $0.date < started }.count,rows.filter { $0.live }.count])
        })
        counts = [15,30,interval].map { db.count(now,minutes:$0) }
    }
    func process(_ e:Object) {
        let tag = e.str("@extra")
        if tag.hasPrefix("history:") { page(e,tag); return }
        if tag.hasPrefix("list:") {
            if e.kind == "ok" { load(String(tag.dropFirst(5))) }
            if e.kind == "error" && e.int("code") != 404 { status = "部分群列表未加载，错误码 \(e.int("code"))" }
            return
        }
        if tag == "getAuthorizationState" { authorize(e); return }
        switch e.kind {
        case "updateAuthorizationState": authorize(e.obj("authorization_state"))
        case "updateConnectionState":
            network = ["connectionStateReady":"已连接","connectionStateUpdating":"同步中","connectionStateWaitingForNetwork":"等待网络","connectionStateConnecting":"连接中"][e.obj("state").kind] ?? "正在连接"
        case "updateNewChat":
            let chat = e.obj("chat")
            let type = chat.obj("type")
            let id = chat.int("id")
            guard type.kind == "chatTypeBasicGroup" || (type.kind == "chatTypeSupergroup" && !type.bool("is_channel")) else { return }
            if chat.bool("has_protected_content") { protectedChats.insert(id); return }
            if !protectedChats.contains(id) { names[id] = chat.str("title") }
        case "updateChatHasProtectedContent":
            let g = e.int("chat_id")
            if e.bool("has_protected_content") {
                protectedChats.insert(g)
                names.removeValue(forKey:g)
                if selected.remove(g) != nil && stage == .running { stop(); status = "群权限已变化，已停止统计。" }
            } else { protectedChats.remove(g) }
        case "updateNewMessage":
            let m = e.obj("message")
            if stage == .running && selected.contains(m.int("chat_id")) && m.int("date") >= started {
                db.accept(m,since:started,live:true)
            }
        case "updateDeleteMessages","updateMessageContent":
            if stage == .running && selected.contains(e.int("chat_id")) { db.update(e) }
        case "error":
            if tag == "setTdlibParameters" { stage = .setup }
            if tag == "checkAuthenticationPassword" { stage = .password }
            if tag == "logOut" { stage = .groups }
            status = "Telegram 返回错误 \(e.int("code"))。请检查网络或本机输入，限制频率时请稍后重试。"
        default: break
        }
    }
    func end() {
        if stage == .closed || stage == .finishing { return }
        stage = .finishing
        qr = nil
        td?.send(ready ? "logOut":"close")
    }
}
