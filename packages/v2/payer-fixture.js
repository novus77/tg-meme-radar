// Only imported by offline tests and replay scripts. Ephemeral message signers never export keys.
import {secp256k1} from "@noble/curves/secp256k1.js"
import {ed25519} from "@noble/curves/ed25519.js"
import {keccak_256} from "@noble/hashes/sha3.js"
import {base58} from "@scure/base"

export function testPayer(network){
  if(network==="solana"){
    const pair=ed25519.keygen()
    return {address:base58.encode(pair.publicKey),
      sign:message=>base58.encode(ed25519.sign(Buffer.from(message),pair.secretKey))}
  }
  if(network!=="bsc")throw Error("Unknown fixture")
  const pair=secp256k1.keygen()
  const publicKey=secp256k1.getPublicKey(pair.secretKey,false)
  const address="0x"+Buffer.from(keccak_256(publicKey.slice(1)).slice(-20)).toString("hex")
  return {address,sign(message){
    const digest=keccak_256(Buffer.from("\x19Ethereum Signed Message:\n"+Buffer.byteLength(message)+message))
    const sig=secp256k1.sign(digest,pair.secretKey,{prehash:false,format:"recovered"})
    return "0x"+Buffer.from(sig.slice(1)).toString("hex")+(sig[0]+27).toString(16)
  }}
}
