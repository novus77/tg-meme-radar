import {ed25519} from "@noble/curves/ed25519.js"
import {secp256k1} from "@noble/curves/secp256k1.js"
import {keccak_256} from "@noble/hashes/sha3.js"
import {bytesToHex} from "@noble/hashes/utils.js"
import {base58} from "@scure/base"

const utf8=new TextEncoder()

export function payerVerifier(signature){
  return {verify(message,payer,network){
    if(typeof signature!=="string"||typeof payer!=="string"||typeof message!=="string"||!message.isWellFormed())
      return false
    try{
      if(network==="bsc")return verifyBsc(message,payer,signature)
      if(network==="solana")return verifySolana(message,payer,signature)
      return false
    }catch{
      // Invalid encodings, scalars and curve points can throw during decoding or recovery.
      return false
    }
  }}
}

function verifyBsc(message,payer,signature){
  if(!/^0x[0-9a-fA-F]{40}$/.test(payer)||!/^0x[0-9a-fA-F]{130}$/.test(signature))return false
  const v=Number.parseInt(signature.slice(-2),16)
  if(v!==27&&v!==28)return false
  const sig=secp256k1.Signature.fromHex(signature.slice(2,-2),"compact")
  if(sig.hasHighS())return false
  const bytes=utf8.encode(message)
  const prefix=utf8.encode("\x19Ethereum Signed Message:\n"+bytes.length)
  const digest=keccak_256.create().update(prefix).update(bytes).digest()
  const key=sig.addRecoveryBit(v-27).recoverPublicKey(digest).toBytes(false)
  return "0x"+bytesToHex(keccak_256(key.subarray(1)).subarray(12))===payer.toLowerCase()
}

function verifySolana(message,payer,signature){
  if(payer.length<32||payer.length>44||signature.length<64||signature.length>88)return false
  const key=base58.decode(payer)
  const sig=base58.decode(signature)
  if(key.length!==32||sig.length!==64)return false
  // Noble's verification equation clears the cofactor. Require both A and R in the prime-order subgroup.
  if(!validPoint(key)||!validPoint(sig.subarray(0,32)))return false
  return ed25519.verify(sig,utf8.encode(message),key,{zip215:false})
}

function validPoint(bytes){
  const point=ed25519.Point.fromBytes(bytes,false)
  return !point.is0()&&point.isTorsionFree()
}
