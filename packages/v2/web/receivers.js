const endpoint="/admin/receivers"
const chains={
  bsc:{title:"BSC",detail:"BNB Smart Chain · BEP-20",hint:"0x 开头的 42 位公开地址",
    label:"BSC 钱包地址",nodes:{publicnode:"BSC · PublicNode",official:"BNB Chain 官方入口"}},
  solana:{title:"Solana",detail:"Solana 主网 · SPL",hint:"填写钱包公钥，不要填代币账户",
    label:"Solana 持有人地址",nodes:{legacy:"Solana Mainnet Beta",official:"Solana Mainnet"}}
}

export function receiverView({el,api,button,tag,dialog,time}){
  const list=el("div","receiver-list",el("p","mut","正在读取本机配置…"))
  const root=el("div","stack receiver-page",
    el("section","card receiver-banner",
      el("div","",el("h2","","USDT 收款钱包"),el("p","mut","每条链可保存一个公开地址。保存后可分别检查链上账户、验证钱包控制权。")),
      tag("实收关闭","dim")),list,
    el("section","card receiver-notes",el("h3","","本机验证说明"),
      el("p","","请使用同一浏览器和本机端口查看配置。退出登录会保留已保存的地址，清除浏览器站点数据后将无法访问原配置。"),
      el("p","","只读核验会向所选公开节点查询地址或关联代币账户。这里不会同步到会员订单，也不会发起转账、代币授权或创建账户。"),
      el("p","","只填公开地址，不要输入私钥、助记词或钱包密码。")))
  api(endpoint).then(result=>list.replaceChildren(...result.items.map(row=>chainCard(row))))
    .catch(error=>list.replaceChildren(el("p","danger",error.message)))
  return root

  function chainCard(row){
    const network=row.network
    const chain=chains[network]
    const bsc=network==="bsc"
    const block=el("section","card receiver")
    block.dataset.receiver=network
    const note=el("div","receiver-note")
    note.setAttribute("role","status")
    const providers=el("select","")
    providers.setAttribute("aria-label",chain.title+" 只读节点")
    for(const [id,name] of Object.entries(chain.nodes))providers.append(new Option(name,id))
    if(row.provider)providers.value=row.provider

    function post(action,extra={}){
      return api(endpoint+"/"+action,{network,version:row.version,...extra})
    }
    async function run(fn){
      if(block.inert)return
      block.inert=true
      note.textContent=""
      try{await fn()}
      catch(error){note.textContent=error.message}
      finally{block.inert=false}
    }
    function replace(next){
      block.replaceWith(chainCard(next))
    }
    function confirm(title,details,label,action){
      const heading=el("h2","",title)
      heading.id="heading"
      dialog.replaceChildren(el("div","stack",heading,...details,el("div","between",
        button("取消",()=>dialog.close()),button(label,()=>{dialog.close();run(action)},"btn primary"))))
      dialog.showModal()
    }
    function edit(){
      const input=el("input","")
      input.autocomplete="off"
      input.spellcheck=false
      input.autocapitalize="none"
      input.placeholder=chain.hint
      input.value=row.address??""
      const save=button("保存地址",()=>{
        const address=input.value.trim()
        const commit=async()=>replace(await post("save",{address}))
        if(!row.address)return run(commit)
        confirm("更换 "+chain.title+" 收款地址",[
          el("p","","更换会清除这条链的只读核验和控制权记录。请核对新地址。"),
          el("code","receiver-value",address)],"确认更换",commit)
      },"btn primary")
      input.oninput=()=>{
        const value=input.value.trim()
        const valid=bsc?/^0x[a-fA-F0-9]{40}$/.test(value):/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
        save.disabled=!valid||(bsc?value.toLowerCase():value)===row.address
        note.textContent=value&&!valid?"格式不符，请只填写"+chain.label+"。":""
      }
      input.oninput()
      return el("div","receiver-address",
        el("label","",chain.label,input),
        el("div","between",el("small","",bsc?"仅检查 Binance-Peg 候选资产":"自动核对 USDT 关联代币账户"),
          el("div","row",row.address?button("取消",()=>replace(row)):"",save)))
    }

    const address=row.address?el("div","receiver-address",el("div","",chain.label,el("code","receiver-value",row.address)),
      el("div","between",el("small","","本机保存 · v"+row.version),
        el("div","row",button("更换地址",()=>{
          for(const control of block.querySelectorAll(".receiver-step button,.receiver-step select"))control.disabled=true
          address.replaceWith(edit())
          block.querySelector("input").focus()
        }),button("移除",()=>confirm("移除 "+chain.title+" 地址",[
          el("p","","将清除这条链的本机配置和验证状态。钱包中的资产不会发生变化。")],"确认移除",
          async()=>replace(await post("clear"))),"btn danger")))):edit()

    const check=button("只读核验",()=>run(async()=>{
      check.textContent="核验中…"
      try{replace(await post("check",{provider:providers.value}))}
      finally{check.textContent="只读核验"}
    }))
    const prove=button(row.verified?"重新验签":"验证控制权",()=>run(async()=>{
      const proof=await post("challenge")
      if(block.isConnected)signatureDialog(row,proof,data=>post("verify",data),replace)
    }))
    check.disabled=prove.disabled=providers.disabled=!row.address
    const status={ok:tag("只读通过","online"),invalid:tag("账户待检查","bad"),offline:tag("节点不可用","bad")}
    const message={
      ok:"上次通过 · "+chain.nodes[row.provider]+" · "+time(row.checked),
      offline:"查询未完成。请稍后重试或换一个节点。",
      invalid:bsc?"请核对网络、合约精度和钱包类型。当前仅支持普通钱包。":"请核对持有人公钥和 USDT 代币账户，账户可能未建立、被冻结或资产不符。"
    }
    block.append(el("div","title",el("div","row",
        el("span","network-art "+network,bsc?"◆":"≋"),
        el("div","",el("h2","",chain.title),el("small","",chain.detail))),
        tag(row.address?"已保存":"未配置",row.address?"":"dim")),
      address,note,
      el("div","receiver-step",el("div","between",el("h3","","链上账户"),status[row.status]??tag("未核验","dim")),
        el("p","mut",message[row.status]??(bsc?"核对主网、候选资产精度和地址类型。":"核对主网、USDT 资产及关联账户的持有人与状态。")),
        !bsc&&row.target?el("small","", "USDT 关联账户",el("code","receiver-value",row.target)):"",
        el("div","between",providers,check)),
      el("div","receiver-step",el("div","between",el("h3","","钱包控制权"),
        row.verified?tag("控制权已验证","online"):tag("未验证","dim")),
        el("div","between",el("p","mut",row.verified?"签名通过 · "+time(row.verified):"签署一条验证消息，无需转账。"),prove)))
    return block
  }

  function signatureDialog(row,proof,verify,replace){
    const title=el("h2","",chains[row.network].title+" · 验证钱包控制权")
    title.id="heading"
    const msg=el("div","receiver-note")
    msg.setAttribute("role","status")
    const choices=wallets(row.network)
    const provider=el("select","")
    provider.setAttribute("aria-label","签名钱包")
    choices.forEach((item,i)=>provider.append(new Option(item.name,String(i))))
    const manual=el("textarea","")
    manual.spellcheck=false
    manual.autocomplete="off"
    manual.rows=3
    manual.setAttribute("aria-label","钱包消息签名")
    manual.placeholder=row.network==="bsc"?"粘贴 0x 开头的消息签名":"粘贴 Base58 消息签名"
    const panel=el("div","stack receiver-proof")
    async function submit(sign){
      if(panel.inert||!panel.isConnected)return
      msg.textContent=""
      panel.inert=true
      try{
        if(Date.now()>=proof.expires)throw Error("请求已过期。请关闭后重新生成。")
        const signature=await sign()
        if(!panel.isConnected||!dialog.open)return
        const result=await verify({nonce:proof.nonce,signature})
        if(!panel.isConnected)return
        replace(result)
        dialog.close()
      }catch(error){msg.textContent=error.message}
      finally{panel.inert=false}
    }
    const connect=button("连接钱包并签名",()=>submit(()=>signMessage(row,proof.message,choices[provider.value].wallet)),"btn primary")
    const paste=button("提交签名",()=>submit(()=>{
      const signature=manual.value.trim()
      if(!(row.network==="bsc"?/^0x[\da-f]{130}$/i:/^[1-9A-HJ-NP-Za-km-z]{64,88}$/).test(signature))
        throw Error("请粘贴匹配网络的消息签名。")
      return signature
    }))
    const copy=button("复制原文",async()=>{
      try{await navigator.clipboard.writeText(proof.message);copy.textContent="已复制"}
      catch{msg.textContent="请手动复制完整原文。"}
    })
    const details=el("details","",el("summary","","手动提交签名"),el("p","mut","请用对应钱包对上方完整原文签署普通消息，不要粘贴密钥。"),manual,paste)
    details.open=!choices.length
    panel.append(title,el("p","","只签署下方文字。如钱包要求转账或代币授权，请拒绝。"),
      el("pre","",proof.message),el("div","between",el("small","","有效至 "+time(proof.expires)),copy),
      choices.length?el("div","between",provider,connect):el("p","mut","未检测到兼容的钱包。可在安装钱包的浏览器打开本机页面，或手动提交签名。"),
      details,msg,button("关闭",()=>dialog.close()))
    dialog.replaceChildren(panel)
    dialog.showModal()
  }
}

function wallets(network){
  const choices=network==="bsc"?[
    {name:"OKX Wallet",wallet:window.okxwallet},{name:"浏览器 EVM 钱包",wallet:window.ethereum}
  ]:[
    {name:"Phantom",wallet:window.phantom?.solana},{name:"OKX Wallet",wallet:window.okxwallet?.solana},
    {name:"浏览器 Solana 钱包",wallet:window.solana}
  ]
  return choices.filter(({wallet},index)=>wallet&&choices.findIndex(c=>c.wallet===wallet)===index&&
    (network==="bsc"?typeof wallet.request==="function":
      typeof wallet.connect==="function"&&typeof wallet.signMessage==="function"))
}

async function signMessage(row,message,wallet){
  const bytes=new TextEncoder().encode(message)
  const mismatch=Error("钱包账号与保存的公开地址不同，请先在钱包中选择正确账号。")
  try{
    if(row.network==="bsc"){
      const accounts=await wallet.request({method:"eth_requestAccounts"})
      if(accounts[0]?.toLowerCase()!==row.address)throw mismatch
      const text="0x"+Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("")
      return await wallet.request({method:"personal_sign",params:[text,accounts[0]]})
    }
    const connected=await wallet.connect()
    if(connected.publicKey?.toString()!==row.address)throw mismatch
    const response=await wallet.signMessage(bytes,"utf8")
    if(response.publicKey&&response.publicKey.toString()!==row.address)throw mismatch
    if(response.signature?.length!==64)throw Error()
    return "base64:"+btoa(String.fromCharCode(...response.signature))
  }catch(error){
    if(error===mismatch)throw error
    throw Error("钱包未完成消息签名。请检查连接或取消后重试。")
  }
}
