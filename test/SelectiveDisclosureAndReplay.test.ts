import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

function computeClaimHash(key: string, value: string, salt: string) {
  return ethers.keccak256(ethers.toUtf8Bytes(`${key}:${value.trim()}:${salt}`));
}

function buildMerkleTree(leaves: string[]) {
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

function verifyMerkleProof(leaf: string, proof: { position: "left" | "right"; hash: string }[], expectedRoot: string) {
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

describe("Binary Merkle Selective Disclosure, Issuer Signature & Anti-Replay (SEC-02, SEC-06)", function () {
  let issuer: any;
  let holder: any;
  let attacker: any;

  beforeEach(async function () {
    [, issuer, holder, attacker] = await ethers.getSigners();
  });

  it("Tao Binary Merkle Tree 8 la (4 tang) va xac minh Merkle Proof cho tung thuoc tinh", async function () {
    const claims: Record<string, string> = {
      studentName: "Le Minh Tu",
      studentId: "0405369",
      major: "Cong nghe Thong tin",
      gpa: "3.85",
      classification: "Xuat sac",
      graduationYear: "2026",
      dateOfBirth: "2002-05-15",
      nationalId: "001202012345",
    };

    const sortedKeys = Object.keys(claims).sort();
    const salts: Record<string, string> = {};
    const leaves = sortedKeys.map((k) => {
      salts[k] = ethers.hexlify(ethers.randomBytes(32));
      return computeClaimHash(k, claims[k], salts[k]);
    });

    const tree = buildMerkleTree(leaves);
    expect(tree.layers.length).to.equal(4);

    sortedKeys.forEach((k, idx) => {
      const proof = getMerkleProof(tree.layers, idx);
      expect(proof.length).to.equal(3);
      expect(verifyMerkleProof(leaves[idx], proof, tree.root)).to.equal(true);
    });

    const tamperedLeaf = computeClaimHash("gpa", "4.00", salts["gpa"]);
    const gpaIndex = sortedKeys.indexOf("gpa");
    const gpaProof = getMerkleProof(tree.layers, gpaIndex);
    expect(verifyMerkleProof(tamperedLeaf, gpaProof, tree.root)).to.equal(false);
  });

  it("Xac minh chu ky so Issuer EIP-191 tren W3C VC 2.0 va chan gia mao", async function () {
    const rootHash = ethers.id("merkle-root-sample");
    const signedPayload = JSON.stringify({
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      credentialHash: rootHash,
      issuer: `did:ethr:${issuer.address}`,
      holder: `did:ethr:${holder.address}`,
    });

    const validSig = await issuer.signMessage(signedPayload);
    const recoveredValid = ethers.verifyMessage(signedPayload, validSig);
    expect(recoveredValid.toLowerCase()).to.equal(issuer.address.toLowerCase());

    const fakeSig = await attacker.signMessage(signedPayload);
    const recoveredFake = ethers.verifyMessage(signedPayload, fakeSig);
    expect(recoveredFake.toLowerCase()).to.not.equal(issuer.address.toLowerCase());
  });

  it("SEC-06: Chan tan cong phat lai VP trong thoi han TTL (trung Nonce) va sai Audience", async function () {
    const usedNonces = new Set<string>();
    const verifyAntiReplay = (payload: any, expectedAudience: string) => {
      if (Date.now() > payload.expiresAt) return { ok: false, code: "EXPIRED_TTL" };
      if (payload.audience !== "PUBLIC_VERIFIER" && payload.audience !== expectedAudience) {
        return { ok: false, code: "AUDIENCE_MISMATCH" };
      }
      if (usedNonces.has(payload.nonce)) return { ok: false, code: "REPLAY_NONCE" };
      usedNonces.add(payload.nonce);
      return { ok: true, code: "OK" };
    };

    const now = Date.now();
    const vpPayload = {
      vcHash: ethers.id("sample-root"),
      holder: holder.address,
      expiresAt: now + 15 * 60 * 1000,
      nonce: ethers.hexlify(ethers.randomBytes(16)),
      audience: "FPT_SOFTWARE",
    };

    expect(verifyAntiReplay(vpPayload, "FPT_SOFTWARE").ok).to.equal(true);
    expect(verifyAntiReplay(vpPayload, "FPT_SOFTWARE")).to.deep.equal({ ok: false, code: "REPLAY_NONCE" });

    const vpForA = { ...vpPayload, nonce: ethers.hexlify(ethers.randomBytes(16)) };
    expect(verifyAntiReplay(vpForA, "VIETTEL_DIGITAL")).to.deep.equal({ ok: false, code: "AUDIENCE_MISMATCH" });

    const expiredVp = { ...vpPayload, nonce: ethers.hexlify(ethers.randomBytes(16)), expiresAt: now - 1000 };
    expect(verifyAntiReplay(expiredVp, "FPT_SOFTWARE")).to.deep.equal({ ok: false, code: "EXPIRED_TTL" });
  });
});
