import {cardLayout} from "../sidepanel/web-cards.js"
import {okxPage} from "./extension/web-worker.js"
import {fail} from "./lib.js"

// Diagnostic only. Link review never modifies host permissions or navigation.
export function inspectSite(value) {
  const invalid={status:"invalid"}
  if(typeof value!=="string"||!/^https:\/\//.test(value)||!URL.canParse(value)||
    /[\\\s]/.test(value)||/\/\.{1,2}(?:\/|$)|%/.test(value.split(/[?#]/)[0]))return invalid
  const url=new URL(value)
  if(url.username||url.password||url.port||!url.hostname.includes(".")||url.hostname.endsWith("."))return invalid
  const host=url.hostname
  if(host==="web3.okx.com"&&!okxPage(value))return invalid
  const site=new Map([["gmgn.ai","gmgn"],["debot.ai","debot"],["dexscreener.com","dex"],["web3.okx.com","okx"]]).get(host)
  return site?{status:"known",host,site}:{status:"unconfirmed",host}
}

function fields(value,keys) {
  if(!value||typeof value!=="object"||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))
    fail(422,"只接受匿名几何字段")
}

function checkBox(box,width,height){
  fields(box,["x","y","width","height"])
  if(!Object.values(box).every(Number.isFinite)||box.x<0||box.y<0||box.width<=0||box.height<=0||
    box.x+box.width>width||box.y+box.height>height)fail(422,"矩形超出视窗")
}

export function evaluateAnchor(sample,prefs) {
  fields(sample,["page","width","height","theme","scale","focused","bottom","frames","avoid"])
  const {width,height,frames,avoid,bottom}=sample
  if(!["market","swap"].includes(sample.page)||!["light","dark"].includes(sample.theme)||
    typeof sample.focused!=="boolean"||typeof bottom!=="boolean"||
    ![width,height,sample.scale].every(n=>Number.isFinite(n)&&n>0)||
    !Array.isArray(frames)||frames.length>64||!Array.isArray(avoid)||avoid.length>64)fail(422,"样本格式无效")
  for(const box of avoid)checkBox(box,width,height)
  for(const frame of frames){
    fields(frame,["at","boxes"])
    if(!Number.isFinite(frame.at)||!Array.isArray(frame.boxes)||frame.boxes.length>32)fail(422,"无效的采样帧")
    for(const box of frame.boxes)checkBox(box,width,height)
  }
  const fixed={state:"fixed",live:false}
  if(!sample.focused||frames.length<2||frames.some(f=>f.boxes.length!==1))return fixed
  const anchor=frames.at(-1).boxes[0]
  // These are offline acceptance tolerances, not a selector for an OKX element.
  if(frames.at(-1).at-frames[0].at<200||frames.some((f,i)=>i&&f.at<=frames[i-1].at)||
    frames.some(f=>Object.keys(anchor).some(key=>Math.abs(anchor[key]-f.boxes[0][key])>1)))return fixed
  const context={site:"okx",avoid,anchor,bottom}
  const layout=side=>cardLayout(width,height,{...prefs,docking:{okx:{
    mode:"follow",side,width:"compact",gap:8,background:"native"}}},context)
  return {state:"sample",live:false,left:layout("left"),right:layout("right")}
}
