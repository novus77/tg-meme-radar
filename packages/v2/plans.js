import {fail} from "./lib.js"

export const planNames = {free:"免费版",plus:"进阶版",vip:"专业版"}
export const day = 86400000
export const prices = Object.freeze({free:"0",plus:"9.9",vip:"19.9"})
export const currency = "USDT"

export function paidPlan(value) {
  if (value !== "plus" && value !== "vip") fail(422,"请选择有效的付费档次")
  return value
}

export function catalog(db) {
  const limits = db.query("SELECT plan,capacity FROM quota_plans").all()
  return Object.entries(planNames).map(([plan,name])=>({
    plan,name,limit:limits.find(row=>row.plan===plan).capacity,
    monthly:prices[plan],
    currency:plan==="free" ? null : currency,
  }))
}

export function period(db,user,now) {
  if (user.vip_from>now || user.vip_until<=now)
    return {plan:"free",from:0,until:0,next:null}
  const term=db.query("SELECT * FROM plan_terms WHERE user_id=?").get(user.id)
  const base={from:user.vip_from,until:user.vip_until,next:null}
  if (!term?.next_plan) return {...base,plan:term?.plan??"vip"}
  if (term.switch_at<=now) return {...base,plan:term.next_plan}
  return {...base,plan:term.plan,until:term.switch_at,next:{plan:term.next_plan,until:user.vip_until}}
}
