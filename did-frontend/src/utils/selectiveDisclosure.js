import { ethers } from "ethers";

export const W3C_VC_V2_CONTEXT = "https://www.w3.org/ns/credentials/v2";

export function generateSalt() {
  const randomBytes = ethers.randomBytes(32);
  return ethers.hexlify(randomBytes);
}

export function computeClaimHash(key, value, salt) {
  const str = `${key}:${String(value ?? "").trim()}:${salt}`;
  return ethers.keccak256(ethers.toUtf8Bytes(str));
}

export function buildMerkleTree(leaves) {
  if (!leaves || leaves.length === 0) {
    return { root: ethers.ZeroHash, layers: [[]] };
  }
  const layers = [leaves.map((h) => h.toLowerCase())];
  let current = layers[0];

  while (current.length > 1) {
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = i + 1 < current.length ? current[i + 1] : current[i];
      const parent = ethers.solidityPackedKeccak256(
        ["bytes32", "bytes32"],
        [left, right]
      );
      next.push(parent.toLowerCase());
    }
    layers.push(next);
    current = next;
  }

  return { root: current[0], layers };
}

export function getMerkleProof(layers, leafIndex) {
  if (!layers || layers.length === 0 || leafIndex < 0 || leafIndex >= layers[0].length) {
    return [];
  }
  const proof = [];
  let idx = leafIndex;
  for (let level = 0; level < layers.length - 1; level++) {
    const layer = layers[level];
    const isRightNode = idx % 2 === 1;
    const siblingIdx = isRightNode ? idx - 1 : idx + 1;
    const siblingHash = siblingIdx < layer.length ? layer[siblingIdx] : layer[idx];
    proof.push({
      position: isRightNode ? "left" : "right",
      hash: siblingHash,
    });
    idx = Math.floor(idx / 2);
  }
  return proof;
}

export function verifyMerkleProof(leaf, proof, expectedRoot) {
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

export function computeCredentialRootHash(claimsWithSalts) {
  const sortedKeys = Object.keys(claimsWithSalts).sort();
  const claimHashes = sortedKeys.map((key) => {
    const item = claimsWithSalts[key];
    return computeClaimHash(key, item.value, item.salt);
  });
  return buildMerkleTree(claimHashes).root;
}

export function buildIssuerSigningMessage(vc) {
  return JSON.stringify({
    credentialHash: vc.credentialHash,
    issuer: vc.issuer,
    holder: vc.credentialSubject?.id,
    validFrom: vc.validFrom || vc.issuanceDate,
    validUntil: vc.validUntil || vc.expirationDate || null,
    type: vc.type,
  });
}

export function attachIssuerProof(vc, issuerSignature, issuerAddress) {
  const signedPayload = buildIssuerSigningMessage(vc);
  return {
    ...vc,
    proof: {
      type: "EthereumPersonalSignature2021",
      created: new Date().toISOString(),
      verificationMethod: `did:ethr:${issuerAddress}#controller`,
      proofPurpose: "assertionMethod",
      signedPayload,
      proofValue: issuerSignature,
    },
  };
}

export function verifyIssuerProof(issuerProof, expectedVcHash, expectedIssuerAddress = null) {
  if (!issuerProof || !issuerProof.proofValue || !issuerProof.signedPayload) {
    return {
      isValid: false,
      recoveredIssuer: null,
      error: "Thiếu chữ ký số của Nhà trường (Issuer Proof) trong văn bằng",
    };
  }
  try {
    const parsed =
      typeof issuerProof.signedPayload === "string"
        ? JSON.parse(issuerProof.signedPayload)
        : issuerProof.signedPayload;

    if (!parsed.credentialHash || parsed.credentialHash.toLowerCase() !== expectedVcHash.toLowerCase()) {
      return {
        isValid: false,
        recoveredIssuer: null,
        error: "Mã băm văn bằng trong chữ ký Issuer không khớp với Merkle Root của VC",
      };
    }

    const messageStr =
      typeof issuerProof.signedPayload === "string"
        ? issuerProof.signedPayload
        : JSON.stringify(issuerProof.signedPayload);

    const recoveredIssuer = ethers.verifyMessage(messageStr, issuerProof.proofValue);

    const claimedIssuerAddr = expectedIssuerAddress
      ? expectedIssuerAddress
      : typeof parsed.issuer === "string" && parsed.issuer.startsWith("did:ethr:")
      ? parsed.issuer.replace("did:ethr:", "")
      : parsed.issuer;

    if (claimedIssuerAddr && recoveredIssuer.toLowerCase() !== claimedIssuerAddr.toLowerCase()) {
      return {
        isValid: false,
        recoveredIssuer,
        error: `Chữ ký số Issuer không khớp (Khôi phục: ${recoveredIssuer} ≠ Đơn vị cấp: ${claimedIssuerAddr})`,
      };
    }

    return {
      isValid: true,
      recoveredIssuer,
      error: null,
    };
  } catch (err) {
    return {
      isValid: false,
      recoveredIssuer: null,
      error: "Chữ ký số Issuer bị hỏng hoặc không hợp lệ: " + (err?.message || String(err)),
    };
  }
}

export function createSaltedCredential({
  issuerDid,
  holderDid,
  credType,
  claims,
  expiresAt = 0,
}) {
  const validFrom = new Date().toISOString();
  const validUntil = expiresAt ? new Date(Number(expiresAt) * 1000).toISOString() : null;
  const claimsWithSalts = {};

  for (const [k, v] of Object.entries(claims)) {
    claimsWithSalts[k] = {
      value: String(v ?? ""),
      salt: generateSalt(),
    };
  }

  const sortedKeys = Object.keys(claimsWithSalts).sort();
  const leaves = sortedKeys.map((k) =>
    computeClaimHash(k, claimsWithSalts[k].value, claimsWithSalts[k].salt)
  );
  const merkleTree = buildMerkleTree(leaves);
  const rootHash = merkleTree.root;

  const vc = {
    "@context": [W3C_VC_V2_CONTEXT, "https://schema.org"],
    type: ["VerifiableCredential", credType, "SaltedMerkleCredential"],
    issuer: issuerDid,
    validFrom,
    ...(validUntil ? { validUntil } : {}),
    merkleAlgorithm: "keccak256-binary-merkle-tree",
    credentialSubject: {
      id: holderDid,
      saltedClaims: claimsWithSalts,
    },
    credentialHash: rootHash,
  };

  return {
    vc,
    rootHash,
    merkleTree,
  };
}

export function createSelectivePresentation(vc, disclosedKeys, options = {}) {
  const saltedClaims = vc.credentialSubject?.saltedClaims || {};
  const allKeys = Object.keys(saltedClaims).sort();

  const presentedClaims = {};
  const blindedHashes = {};
  const allLeafHashes = [];

  for (const key of allKeys) {
    const claim = saltedClaims[key];
    const claimHash = computeClaimHash(key, claim.value, claim.salt);
    allLeafHashes.push(claimHash);

    if (disclosedKeys.includes(key)) {
      presentedClaims[key] = {
        value: claim.value,
        salt: claim.salt,
        disclosed: true,
      };
    } else {
      blindedHashes[key] = claimHash;
    }
  }

  const merkleTree = buildMerkleTree(allLeafHashes);
  const merkleProofs = {};
  allKeys.forEach((key, idx) => {
    if (disclosedKeys.includes(key)) {
      merkleProofs[key] = getMerkleProof(merkleTree.layers, idx);
    }
  });

  const now = Date.now();
  const ttlMinutes = options.expiresInMinutes || 15;
  const expirationTimestamp = now + ttlMinutes * 60 * 1000;
  const nonce = options.nonce || ethers.hexlify(ethers.randomBytes(16));
  const audience = options.audience || "PUBLIC_VERIFIER";

  const presentationPayload = {
    "@context": [W3C_VC_V2_CONTEXT],
    vcHash: vc.credentialHash,
    holder: vc.credentialSubject?.id,
    timestamp: now,
    expiresAt: expirationTimestamp,
    nonce,
    audience,
    disclosedKeys: [...disclosedKeys].sort(),
    ...(vc.proof ? { issuerProof: vc.proof } : {}),
  };

  return {
    presentationPayload,
    presentedClaims,
    blindedHashes,
    merkleProofs,
    merkleDepth: merkleTree.layers.length,
    issuerProof: vc.proof || null,
    allKeys,
    expirationTimestamp,
    nonce,
    audience,
  };
}

export function verifySelectiveDisclosure(presentation) {
  const {
    presentedClaims = {},
    blindedHashes = {},
    merkleProofs = null,
    allKeys = [],
    vcHash,
  } = presentation;

  const sortedKeys = [...allKeys].sort();
  const reconstructedHashes = [];
  const disclosedLeaves = {};

  for (const key of sortedKeys) {
    if (presentedClaims[key] && presentedClaims[key].disclosed) {
      const item = presentedClaims[key];
      const h = computeClaimHash(key, item.value, item.salt);
      reconstructedHashes.push(h);
      disclosedLeaves[key] = h;
    } else if (blindedHashes[key]) {
      reconstructedHashes.push(blindedHashes[key]);
    } else {
      throw new Error(`Thiếu cam kết băm cho thuộc tính: ${key}`);
    }
  }

  const tree = buildMerkleTree(reconstructedHashes);
  const calculatedRootHash = tree.root;
  let isHashValid = calculatedRootHash.toLowerCase() === vcHash.toLowerCase();

  let verifiedProofsCount = 0;
  if (isHashValid && merkleProofs && typeof merkleProofs === "object") {
    for (const [key, proof] of Object.entries(merkleProofs)) {
      if (disclosedLeaves[key]) {
        const ok = verifyMerkleProof(disclosedLeaves[key], proof, vcHash);
        if (!ok) {
          isHashValid = false;
          break;
        }
        verifiedProofsCount++;
      }
    }
  }

  return {
    isValid: isHashValid,
    calculatedRootHash,
    expectedRootHash: vcHash,
    treeDepth: tree.layers.length,
    leafCount: reconstructedHashes.length,
    verifiedProofsCount,
  };
}
