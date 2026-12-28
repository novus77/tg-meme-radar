import { skinNames } from "../web/skins.js"

// Chrome match patterns do not distinguish loopback ports. Ignore other workspaces.
if (location.origin === RADAR_ORIGIN && location.pathname === "/") {
  new MutationObserver(()=>{
    if (!document.hidden) chrome.runtime.sendMessage({type:"guest-skin-changed"}).catch(()=>{})
  }).observe(document.documentElement,{attributes:true,attributeFilter:["data-skin"]})
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("side.html") ||
        message.type !== "guest-skin") return
    const entry = document.querySelector("[data-guest-theme]")
    if (entry && Object.hasOwn(skinNames, message.theme))
      document.dispatchEvent(new CustomEvent("radar-guest-skin", {detail:message.theme}))
    reply({skin:document.documentElement.dataset.skin, preference:entry?.dataset.guestTheme})
  })
}
