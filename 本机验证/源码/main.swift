import SwiftUI
import AppKit

struct Screen: View {
    @ObservedObject var model: Check
    @State private var apiID = ""
    @State private var hash = ""
    @State private var password = ""
    @State private var search = ""
    @State private var address = ""
    let color = Color(red:0.1,green:0.77,blue:0.61)
    var matched: [Int] {
        model.names.keys.filter { id in
            search.isEmpty || (model.names[id] ?? "").localizedCaseInsensitiveContains(search)
        }.sorted { model.names[$0] ?? "" < model.names[$1] ?? "" }
    }
    var body: some View {
        VStack(alignment:.leading,spacing:18) {
            HStack {
                Image(systemName:"waveform.path.ecg").font(.title).foregroundStyle(color)
                Text("群聊验证").font(.title2.bold())
                Spacer()
                Text(model.network.isEmpty ? "本机验证 · TDLib" : model.network).foregroundStyle(.secondary)
            }
            Divider()
            switch model.stage {
            case .setup: setup
            case .connecting:
                ProgressView("等待 Telegram 响应…")
                if !model.status.isEmpty { Button("重新请求二维码") { model.qrLogin() } }
            case .scan:
                Text("用手机 Telegram 确认本机登录").font(.title3.bold())
                Text("在手机上打开「设置 → 设备 → 连接桌面设备」，扫描下方二维码。二维码只用于本机登录，请勿分享。")
                if let image = model.qr {
                    Image(nsImage:image).interpolation(.none).padding(16).background(.white).frame(maxWidth:.infinity)
                }
            case .password:
                Text("Telegram 两步验证").font(.title3.bold())
                SecureField("在本机输入两步验证密码",text:$password).textFieldStyle(.roundedBorder)
                Button("向 Telegram 验证") {
                    model.stage = .connecting
                    model.status = ""
                    model.td?.send("checkAuthenticationPassword",["password":password])
                    password = ""
                }.disabled(password.isEmpty).buttonStyle(.borderedProminent)
            case .groups: picker
            case .running: totals
            case .finishing, .closed: ProgressView("正在关闭本次独立连接…")
            }
            Spacer(minLength:0)
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.orange) }
            Divider()
            HStack {
                Text("不发消息 · 不存聊天正文 · 汇总仅供本机核对").font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button(model.ready ? "退出本次登录并关闭" : "关闭") { NSApp.terminate(nil) }
                    .disabled(model.stage == .finishing)
            }
        }.padding(26).frame(minWidth:680,minHeight:610).tint(color)
    }
    var setup: some View {
        VStack(alignment:.leading,spacing:16) {
            Text("连接你的 Telegram 账号").font(.title.bold())
            Text("使用 Telegram 官方 TDLib 建立单独的客户端登录。授权范围是整个账号，验证工具仅对稍后勾选的群计算提及次数。").foregroundStyle(.secondary)
            GroupBox {
                VStack(alignment:.leading,spacing:13) {
                    Link("打开 my.telegram.org → API development tools ↗",destination:URL(string:"https://my.telegram.org/apps")!)
                    Text("应用 api_id").font(.headline)
                    TextField("数字",text:$apiID).textFieldStyle(.roundedBorder)
                    Text("应用 api_hash").font(.headline)
                    SecureField("仅在本机输入，不要发送到聊天中",text:$hash).textFieldStyle(.roundedBorder)
                    HStack {
                        Button("继续并生成登录二维码") {
                            guard let id = Int(apiID) else { return }
                            model.initialize(id,hash:hash.trimmingCharacters(in:.whitespacesAndNewlines))
                            hash = ""
                        }.disabled(!model.initialized || (Int32(apiID) ?? 0) <= 0 || hash.trimmingCharacters(in:.whitespacesAndNewlines).count != 32)
                         .buttonStyle(.borderedProminent).controlSize(.large)
                        Spacer()
                        Text(model.initialized ? "TDLib 就绪" : "正在启动").foregroundStyle(.secondary)
                    }
                }.padding(14)
            }
            Text("扫码后请选择 1–2 个允许测试的群。将回查最近 24 小时内账号可见的消息，并接收实时更新。退出会注销这次独立登录，不影响其他设备。").font(.callout).foregroundStyle(.secondary)
        }
    }
    var picker: some View {
        VStack(alignment:.leading,spacing:12) {
            Text("请选择允许测试的群聊").font(.title3.bold())
            Text("发现 \(model.names.count) 个候选群，已选 \(model.selected.count) / 2。请确认有权处理所选内容，受保护的群不参与。").foregroundStyle(.secondary)
            TextField("按群名搜索",text:$search).textFieldStyle(.roundedBorder)
            List(matched,id:\.self) { id in
                Toggle(model.names[id] ?? "",isOn:Binding(get:{model.selected.contains(id)},set:{ checked in
                    if checked { model.selected.insert(id) } else { model.selected.remove(id) }
                })).disabled(model.selected.count >= 2 && !model.selected.contains(id)).padding(.vertical,4)
            }
            HStack {
                Button("开始回查并接收新消息") { model.start() }.buttonStyle(.borderedProminent).disabled(model.selected.isEmpty)
                Button("继续加载群列表") { model.load("Main"); model.load("Archive") }
            }
        }
    }
    var ranking: [String] {
        let index = model.counts.last ?? [:]
        return Set(model.counts.flatMap { $0.keys }).filter { address.isEmpty || $0.localizedCaseInsensitiveContains(address) }
            .sorted { (index[$0] ?? 0) > (index[$1] ?? 0) }
    }
    var totals: some View {
        VStack(alignment:.leading,spacing:12) {
            ForEach(model.selected.sorted(),id:\.self) { id in
                HStack {
                    Text(model.names[id] ?? "").lineLimit(1).font(.headline)
                    Spacer()
                    Text("历史 \(model.stats[id]?.first ?? 0)   实时 \(model.stats[id]?.last ?? 0)").monospacedDigit()
                    Text(model.progress[id] ?? "").foregroundStyle(.secondary)
                }
            }
            HStack {
                TextField("按地址筛选",text:$address).textFieldStyle(.roundedBorder)
                Text("自定义分钟")
                TextField("分钟",value:$model.interval,format:.number.grouping(.never)).frame(width:58).textFieldStyle(.roundedBorder)
                Stepper("分钟",value:$model.interval,in:1...1440).labelsHidden()
            }.onChange(of:model.interval) { _, minutes in model.interval = max(1,min(minutes,1440)); model.summarize() }
            HStack {
                Text("候选地址（按不同消息计数）")
                Spacer()
                ForEach([15,30,model.interval].indices,id:\.self) { i in
                    Text("\([15,30,model.interval][i]) 分钟").frame(width:68,alignment:.trailing)
                }
            }.font(.callout).foregroundStyle(.secondary)
            List(ranking,id:\.self) { token in
                HStack {
                    Text(token).textSelection(.enabled).font(.system(size:12,design:.monospaced)).lineLimit(1).truncationMode(.middle)
                    Spacer()
                    ForEach(model.counts.indices,id:\.self) { i in
                        Text(String(model.counts[i][token] ?? 0)).monospacedDigit().frame(width:68,alignment:.trailing)
                    }
                }
            }.overlay { if ranking.isEmpty { Text("当前窗口暂无匹配的地址").foregroundStyle(.secondary) } }
            Text("统计所选群的可用入站消息。地址仅经格式筛选，可能包含钱包或池地址。未核实代币身份。").font(.caption).foregroundStyle(.secondary)
            HStack {
                Button("重新核对历史") { for g in model.selected { model.fetch(g,0) } }.disabled(!model.pending.isEmpty)
                Button("停止并重选群聊") { model.stop() }
                Spacer()
                Text("每秒更新 · 最长 24 小时").font(.caption)
            }
        }
    }
}

final class Delegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let check = Check()
    var window: NSWindow!
    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:765,height:645),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title = "Meme 雷达 · 本机验证"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.sharingType = .none
        window.contentView = NSHostingView(rootView:Screen(model:check))
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        check.run()
    }
    func windowShouldClose(_ sender:NSWindow) -> Bool { NSApp.terminate(nil); return false }
    func applicationShouldTerminate(_ sender:NSApplication) -> NSApplication.TerminateReply {
        if check.stage == .closed || check.td == nil { return .terminateNow }
        check.end()
        return .terminateCancel
    }
}
if CommandLine.arguments.contains("--probe") {
    guard let client = Telegram() else { fatalError("TDLib unavailable") }
    client.send("getOption",["name":"version"])
    client.send("getAuthorizationState")
    for _ in 0..<200 {
        guard let e = client.read(0.05) else {break}
        if e.str("@extra") == "getOption" { print("TDLib",e.str("value")) }
        if e.str("@extra") == "getAuthorizationState" { print(e.kind) }
    }
    client.send("close")
    exit(0)
}
let app = NSApplication.shared
let delegate = Delegate()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
