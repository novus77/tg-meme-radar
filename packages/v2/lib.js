import {createHash, randomUUID} from "node:crypto"
export const id = () => randomUUID()
export const hash = value => createHash("sha256").update(value).digest("hex")
export function fail(status,message){throw Object.assign(new Error(message),{status})}
export function audit(db,actor,action,target){
 db.query("INSERT INTO audit(at,actor,action,target) VALUES(?,?,?,?)").run(Date.now(),actor,action,target)
}
export function bump(db,userId){
 if(userId)return db.query("UPDATE users SET version=version+1 WHERE id=?").run(userId)
 db.run("UPDATE users SET version=version+1")
}
export function label(value,max=40){
 if(typeof value!=="string"||!value.trim()||value.length>max||/[<>\x00-\x1f]/.test(value))fail(422,"名称或说明无效")
 return value.trim()
}
export function bool(v){if(typeof v!=="boolean")fail(422,"开关值无效");return Number(v)}
export function integer(v,min,max){if(!Number.isSafeInteger(v)||v<min||v>max)fail(422,"数字超出范围");return v}
export function service(db,key){return !!db.query("SELECT enabled FROM services WHERE id=?").get(key)?.enabled}
