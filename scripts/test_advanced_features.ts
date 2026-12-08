import { network } from "hardhat";

function buildMerkleTree(ethers: any, leaves: string[]) {
  const layers: string[][] = [leaves.map((h) => h.toLowerCase())];
  let current = layers[0];
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = i + 1 < current.length ? current[i + 1] : current[i];
      next.push(ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [left, right]).toLowerCase());
    }
    layers.push(next);
    current = next;
  }
  return { root: current[0], layers };
}

function getMerkleProof(layers: string[][], leafIndex: number) {
  const proof: { position: "left" | "right"; hash: string }[] = [];
  let idx = leafIndex;
  for (let level = 0; level < layers.length - 1; level++) {
    const layer = layers[level];
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    proof.push({
      position: isRight ? "left" : "right",
      hash: siblingIdx < layer.length ? layer[siblingIdx] : layer[idx],
    });
    idx = Math.floor(idx / 2);
  }
  return proof;
}

function verifyMerkleProof(ethers: any, leaf: string, proof: { position: "left" | "right"; hash: string }[], expectedRoot: string) {
  let current = leaf.toLowerCase();
  for (const step of proof) {
    const sibling = step.hash.toLowerCase();
    current =
      step.position === "left"
        ? ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [sibling, current]).toLowerCase()
        : ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [current, sibling]).toLowerCase();
  }
  return current === expectedRoot.toLowerCase();
}

async function main() {
  console.log("==========================================================================");
  console.log("THUC NGHIEM: BINARY MERKLE SELECTIVE DISCLOSURE, ISSUER SIG & SEC-06");
  console.log("==========================================================================\n");

  const { ethers } = await network.create();
  const [deployer, issuerWallet, studentWallet, verifierWallet, attackerWallet] = await ethers.getSigners();

  const didRegistry = await ethers.deployContract("DIDRegistry");
  await didRegistry.waitForDeployment();
  const credRegistry = await ethers.deployContract("CredentialRegistry");
  await credRegistry.waitForDeployment();
  await (await credRegistry.connect(deployer).authorizeIssuer(issuerWallet.address)).wait();

  const identityVerifier = await ethers.deployContract("IdentityVerifier", [
    await didRegistry.getAddress(),
    await credRegistry.getAddress(),
  ]);
  await identityVerifier.waitForDeployment();

  await (await didRegistry.connect(studentWallet).registerDID(`pubkey-${studentWallet.address.slice(2, 10)}`, "https://did.edu.vn/student")).wait();

  const rawClaims: Record<string, string> = {
    studentName: "Le Minh Tu",
    studentId: "0405369",
    major: "Cong nghe Thong tin",
    gpa: "3.85",
    classification: "Xuat sac",
    graduationYear: "2026",
    dateOfBirth: "2002-05-15",
    nationalId: "001202012345",
  };

  console.log("[1] Khoi tao W3C VC 2.0 + Salted Binary Merkle Tree + Chu ky so Issuer...");
  const t0 = performance.now();
  const claimsWithSalts: Record<string, { value: string; salt: string }> = {};
  for (const [k, v] of Object.entries(rawClaims)) {
    claimsWithSalts[k] = { value: v, salt: ethers.hexlify(ethers.randomBytes(32)) };
  }
  const sortedKeys = Object.keys(claimsWithSalts).sort();
  const leaves = sortedKeys.map((key) => {
    const item = claimsWithSalts[key];
    return ethers.keccak256(ethers.toUtf8Bytes(`${key}:${item.value.trim()}:${item.salt}`));
  });
  const merkleTree = buildMerkleTree(ethers, leaves);
  const rootHash = merkleTree.root;

  const issuerSignedPayload = JSON.stringify({
    "@context": ["https://www.w3.org/ns/credentials/v2"],
    credentialHash: rootHash,
    issuer: `did:ethr:${issuerWallet.address}`,
    holder: `did:ethr:${studentWallet.address}`,
    validFrom: new Date().toISOString(),
  });
  const issuerSignature = await issuerWallet.signMessage(issuerSignedPayload);
  const t1 = performance.now();

  console.log(`    Binary Merkle Root : ${rootHash}`);
  console.log(`    So la / So tang    : ${leaves.length} la / ${merkleTree.layers.length} tang`);
  console.log(`    Thoi gian khoi tao : ${(t1 - t0).toFixed(3)} ms`);

  const txIssue = await credRegistry.connect(issuerWallet).issueCredential(
    studentWallet.address,
    rootHash,
    "BachelorDegree",
    0
  );
  const receiptIssue = await txIssue.wait();
  console.log(`    Gas cap phat on-chain: ${receiptIssue?.gasUsed.toString()} gas\n`);

  console.log("[2] Sinh Verifiable Presentation (Selective Disclosure + Nonce + Audience + TTL)...");
  const disclosedKeys = ["studentName", "major", "classification", "graduationYear"];
  const presentedClaims: Record<string, { value: string; salt: string }> = {};
  const blindedHashes: Record<string, string> = {};
  const merkleProofs: Record<string, { position: "left" | "right"; hash: string }[]> = {};

  sortedKeys.forEach((key, idx) => {
    if (disclosedKeys.includes(key)) {
      presentedClaims[key] = claimsWithSalts[key];
      merkleProofs[key] = getMerkleProof(merkleTree.layers, idx);
    } else {
      blindedHashes[key] = leaves[idx];
    }
  });

  const now = Date.now();
  const vpNonce = ethers.hexlify(ethers.randomBytes(16));
  const presentationPayload = {
    "@context": ["https://www.w3.org/ns/credentials/v2"],
    vcHash: rootHash,
    holder: studentWallet.address,
    timestamp: now,
    expiresAt: now + 15 * 60 * 1000,
    nonce: vpNonce,
    audience: "FPT_SOFTWARE",
    disclosedKeys: [...disclosedKeys].sort(),
    issuerProof: {
      type: "EthereumPersonalSignature2021",
      signedPayload: issuerSignedPayload,
      proofValue: issuerSignature,
    },
  };

  const payloadString = JSON.stringify(presentationPayload);
  const holderSignature = await studentWallet.signMessage(payloadString);

  console.log("[3] Xac minh tai Verifier (FPT_SOFTWARE) - Lan 1 (Hop le)...");
  const usedNonces = new Set<string>();

  function verifyAtVerifier(vpPayloadStr: string, sig: string, currentVerifierAudience: string) {
    const p = JSON.parse(vpPayloadStr);
    if (Date.now() > p.expiresAt) return { ok: false, reason: "SEC-02: VP da het han TTL" };
    if (p.audience !== "PUBLIC_VERIFIER" && p.audience !== currentVerifierAudience) {
      return { ok: false, reason: `SEC-06b: Sai Audience (${p.audience} != ${currentVerifierAudience})` };
    }
    if (usedNonces.has(p.nonce)) {
      return { ok: false, reason: `SEC-06a: Phat hien trung Nonce (${p.nonce.slice(0, 12)}...) trong thoi han TTL` };
    }
    const recHolder = ethers.verifyMessage(vpPayloadStr, sig);
    if (recHolder.toLowerCase() !== p.holder.toLowerCase()) {
      return { ok: false, reason: "Chu ky Holder khong hop le" };
    }
    const recIssuer = ethers.verifyMessage(p.issuerProof.signedPayload, p.issuerProof.proofValue);
    if (recIssuer.toLowerCase() !== issuerWallet.address.toLowerCase()) {
      return { ok: false, reason: "Chu ky Issuer khong hop le" };
    }
    for (const k of disclosedKeys) {
      const leafHash = ethers.keccak256(ethers.toUtf8Bytes(`${k}:${presentedClaims[k].value.trim()}:${presentedClaims[k].salt}`));
      if (!verifyMerkleProof(ethers, leafHash, merkleProofs[k], p.vcHash)) {
        return { ok: false, reason: `SEC-03: Merkle Proof that bai cho thuoc tinh ${k}` };
      }
    }
    usedNonces.add(p.nonce);
    return { ok: true, reason: "HOP LE" };
  }

  const res1 = verifyAtVerifier(payloadString, holderSignature, "FPT_SOFTWARE");
  const [onChainValid] = await credRegistry.connect(verifierWallet).verifyCredential(rootHash);
  console.log(`    Lan 1 tai FPT_SOFTWARE : ${res1.ok && onChainValid ? "DAT (HOP LE)" : "LOI"} | On-chain: ${onChainValid}`);

  console.log("\n[4] MO PHONG CAC KICH BAN TAN CONG AN NINH (SEC-02, SEC-03, SEC-06)...");

  const resSec06a = verifyAtVerifier(payloadString, holderSignature, "FPT_SOFTWARE");
  console.log(`    SEC-06a (Phat lai trong TTL 15 phut) : ${!resSec06a.ok ? "BI CHAN 100%" : "LOI"} -> ${resSec06a.reason}`);

  const freshPayloadForFpt = JSON.stringify({ ...presentationPayload, nonce: ethers.hexlify(ethers.randomBytes(16)) });
  const freshSigForFpt = await studentWallet.signMessage(freshPayloadForFpt);
  const resSec06b = verifyAtVerifier(freshPayloadForFpt, freshSigForFpt, "VIETTEL_DIGITAL");
  console.log(`    SEC-06b (Gui VP sai Audience)        : ${!resSec06b.ok ? "BI CHAN 100%" : "LOI"} -> ${resSec06b.reason}`);

  const expiredPayload = JSON.stringify({ ...presentationPayload, nonce: ethers.hexlify(ethers.randomBytes(16)), expiresAt: now - 1000 });
  const expiredSig = await studentWallet.signMessage(expiredPayload);
  const resSec02 = verifyAtVerifier(expiredPayload, expiredSig, "FPT_SOFTWARE");
  console.log(`    SEC-02  (Phat lai sau khi het TTL)   : ${!resSec02.ok ? "BI CHAN 100%" : "LOI"} -> ${resSec02.reason}`);

  const tamperedLeaf = ethers.keccak256(ethers.toUtf8Bytes(`studentName:Nguyen Van Gia:${presentedClaims["studentName"].salt}`));
  const tamperedProofOk = verifyMerkleProof(ethers, tamperedLeaf, merkleProofs["studentName"], rootHash);
  console.log(`    SEC-03  (Sua thuoc tinh cong khai)   : ${!tamperedProofOk ? "BI CHAN 100%" : "LOI"} -> Merkle Proof sai lech Root`);

  const fakeIssuerSig = await attackerWallet.signMessage(issuerSignedPayload);
  const fakeIssuerPayload = JSON.stringify({
    ...presentationPayload,
    nonce: ethers.hexlify(ethers.randomBytes(16)),
    issuerProof: { type: "EthereumPersonalSignature2021", signedPayload: issuerSignedPayload, proofValue: fakeIssuerSig },
  });
  const fakeIssuerHolderSig = await studentWallet.signMessage(fakeIssuerPayload);
  const resFakeIssuer = verifyAtVerifier(fakeIssuerPayload, fakeIssuerHolderSig, "FPT_SOFTWARE");
  console.log(`    ISSUER  (Gia mao chu ky Nha truong)  : ${!resFakeIssuer.ok ? "BI CHAN 100%" : "LOI"} -> ${resFakeIssuer.reason}`);

  const txAudit = await identityVerifier.connect(verifierWallet).verifyIdentity(studentWallet.address, rootHash);
  const recAudit = await txAudit.wait();
  console.log(`\n    Gas ghi Audit Log (tuy chon)         : ${recAudit?.gasUsed.toString()} gas`);
  console.log("==========================================================================");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
