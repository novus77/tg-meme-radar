import {expect,test} from "bun:test"
import {generateKeyPairSync,sign} from "node:crypto"
import {secp256k1} from "@noble/curves/secp256k1.js"
import {keccak_256} from "@noble/hashes/sha3.js"
import {base58} from "@scure/base"
import {payerVerifier} from "./payer-signature.js"

const message='{"purpose":"fixed-order-v1","account":"雷达📡","order":"A","domain":"https://a.test"}'

function personalSign(text){
  const secret=secp256k1.utils.randomSecretKey()
  const publicKey=secp256k1.getPublicKey(secret,false)
  const payer="0x"+Buffer.from(keccak_256(publicKey.slice(1))).toString("hex").slice(-40)
  const payload=Buffer.from("\x19Ethereum Signed Message:\n"+Buffer.byteLength(text)+text)
  const signed=secp256k1.sign(keccak_256(payload),secret,{prehash:false,format:"recovered"})
  secret.fill(0)
  return {payer,signature:"0x"+Buffer.from(signed.slice(1)).toString("hex")+(27+signed[0]).toString(16)}
}

function signMessage(text){
  const pair=generateKeyPairSync("ed25519")
  const key=pair.publicKey.export({format:"jwk"})
  return {payer:base58.encode(Buffer.from(key.x,"base64url")),
    signature:base58.encode(sign(null,Buffer.from(text),pair.privateKey))}
}

for(const [network,signText,other] of [["bsc",personalSign,"solana"],["solana",signMessage,"bsc"]]){
  test(network+" 同步验证 UTF-8 原文，拒绝改单、换站点、替换付款人与签名、跨链",()=>{
    const proof=signText(message)
    const another=signText(message)
    const verifier=payerVerifier(proof.signature)
    expect(verifier.verify(message,proof.payer,network)).toBe(true)
    expect(verifier.verify(message.replace('"A"','"B"'),proof.payer,network)).toBe(false)
    expect(verifier.verify(message.replace("a.test","b.test"),proof.payer,network)).toBe(false)
    expect(verifier.verify(message+"\n",proof.payer,network)).toBe(false)
    expect(verifier.verify(message,another.payer,network)).toBe(false)
    expect(payerVerifier(another.signature).verify(message,proof.payer,network)).toBe(false)
    expect(verifier.verify(message,proof.payer,other)).toBe(false)
    expect(verifier.verify(message,proof.payer,"unknown")).toBe(false)
  })

  test(network+" 严格检查类型、编码和长度，错误输入始终返回 false",()=>{
    const text=message+"\uFFFD"
    const proof=signText(text)
    const verifier=payerVerifier(proof.signature)
    expect(verifier.verify(text,proof.payer,network)).toBe(true)
    // TextEncoder would silently turn the lone surrogate into the signed replacement character.
    for(const invalid of [null,undefined,{},123,[text],message+"\uD800"]){
      expect(verifier.verify(invalid,proof.payer,network)).toBe(false)
    }
    for(const invalid of [null,[proof.payer],proof.payer.slice(1),proof.payer+" ",proof.payer+"\n"]){
      expect(verifier.verify(text,invalid,network)).toBe(false)
    }
    for(const invalid of [null,[proof.signature],proof.signature.slice(1),proof.signature+"0",proof.signature+"\n"]){
      expect(payerVerifier(invalid).verify(text,proof.payer,network)).toBe(false)
    }
  })
}

test("BSC personal_sign 仅接受规范的 r、低 s 和 27/28 的 v",()=>{
  const proof=personalSign(message)
  const verify=signature=>payerVerifier(signature).verify(message,proof.payer,"bsc")
  const compact=proof.signature.slice(2,-2)
  const v=proof.signature.slice(-2)
  const flipped=v==="1b"?"1c":"1b"
  const sig=secp256k1.Signature.fromHex(compact,"compact")
  const high=new secp256k1.Signature(sig.r,secp256k1.Point.Fn.neg(sig.s))
  const altered=Buffer.from(compact,"hex")
  altered[63]^=1
  expect(verify("0x"+altered.toString("hex")+v)).toBe(false)
  expect(verify("0x"+high.toHex("compact")+flipped)).toBe(false)
  for(const suffix of ["","00","01","1d","25","ff",flipped]){
    expect(verify("0x"+compact+suffix)).toBe(false)
  }
  for(const invalid of ["0".repeat(64),"f".repeat(64),"g".repeat(64)]){
    expect(verify("0x"+invalid+compact.slice(64)+v)).toBe(false)
    expect(verify("0x"+compact.slice(0,64)+invalid+v)).toBe(false)
  }
})

test("Solana 拒绝错误字节数、非规范点、小阶点和越界标量",()=>{
  const proof=signMessage(message)
  const bytes=base58.decode(proof.signature)
  const verify=(signature,payer=proof.payer)=>payerVerifier(base58.encode(signature)).verify(message,payer,"solana")
  const altered=bytes.slice()
  altered[32]^=1
  expect(verify(altered)).toBe(false)
  expect(payerVerifier("0"+proof.signature.slice(1)).verify(message,proof.payer,"solana")).toBe(false)
  expect(verify(bytes,"0"+proof.payer.slice(1))).toBe(false)
  expect(verify(bytes.slice(1))).toBe(false)
  expect(verify(new Uint8Array(65))).toBe(false)
  expect(verify(bytes,base58.encode(base58.decode(proof.payer).slice(1)))).toBe(false)
  for(const point of [new Uint8Array(32),Uint8Array.of(1,...new Uint8Array(31)),new Uint8Array(32).fill(255)]){
    expect(verify(bytes,base58.encode(point))).toBe(false)
    const invalid=bytes.slice()
    invalid.set(point)
    expect(verify(invalid)).toBe(false)
  }
  expect(verify(bytes.fill(255,32))).toBe(false)
})
