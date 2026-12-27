import {createHmac,timingSafeEqual} from "node:crypto"
import {fail,label} from "./lib.js"

// Offline test-mode implementation of the timestamp.v1 webhook envelope.
// The exact signed bytes are authenticated before any JSON field is read.
export function sandboxVerifier(keys,clock=Date.now) {
  if(!keys.length||keys.some(key=>!(key instanceof Uint8Array)||!key.length))fail(503,"未配置测试验签材料")
  return (raw,header)=>{
    if(!(raw instanceof Uint8Array)||raw.length>1048576||typeof header!=="string"||header.length>4096)
      fail(403,"回调格式无效")
    const parts=header.split(",").map(part=>part.trim())
    const times=parts.filter(part=>part.startsWith("t="))
    const signatures=parts.filter(part=>/^v1=[a-f0-9]{64}$/i.test(part)).map(part=>Buffer.from(part.slice(3),"hex"))
    if(times.length!==1||!/^t=\d{1,12}$/.test(times[0])||!signatures.length)fail(403,"无效的签名头")
    const stamp=times[0].slice(2)
    if(Math.abs(Math.floor(clock()/1000)-Number(stamp))>300)fail(403,"回调时间已过期")
    const verified=keys.some(key=>{
      const expected=createHmac("sha256",key).update(stamp+".").update(raw).digest()
      return signatures.some(signature=>timingSafeEqual(expected,signature))
    })
    if(!verified)fail(403,"签名未通过")
    const event=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))
    const object=event?.data?.object
    if(event?.object!=="event"||event.livemode!==false||!object||object.livemode===true)
      fail(403,"仅允许测试通知")
    const refund=["refund.created","refund.updated","refund.failed"].includes(event.type)&&object.object==="refund"
    if(!refund&&(event.type!=="payment_intent.succeeded"||object.object!=="payment_intent"))
      fail(422,"不处理该事件")
    return {environment:"sandbox",type:refund?"refund":"payment_confirmed",id:label(event.id,180),
      reference:label(object.metadata?.reference,128),charge:label(refund?object.payment_intent:object.id,180),
      refundId:refund?label(object.id,180):undefined}
  }
}
