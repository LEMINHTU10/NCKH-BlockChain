import { ethers } from "ethers";

export function generateSalt() {
  const randomBytes = ethers.randomBytes(32);
  return ethers.hexlify(randomBytes);
}

export function computeClaimHash(key, value, salt) {
  const str = `${key}:${String(value ?? "").trim()}:${salt}`;
  return ethers.keccak256(ethers.toUtf8Bytes(str));
}

export function computeCredentialRootHash(claimsWithSalts) {
  const sortedKeys = Object.keys(claimsWithSalts).sort();
  const claimHashes = sortedKeys.map((key) => {
    const item = claimsWithSalts[key];
    return computeClaimHash(key, item.value, item.salt);
  });

  const combined = claimHashes.join("");
  return ethers.keccak256(ethers.toUtf8Bytes(combined));
}

/**
 * Tạo một Verifiable Credential có hỗ trợ Salted Claims
 */
export function createSaltedCredential({
  issuerDid,
  holderDid,
  credType,
  claims, // { studentName, studentId, major, gpa, classification, graduationYear, dateOfBirth, nationalId }
  expiresAt = 0,
}) {
  const issuanceDate = new Date().toISOString();
  const claimsWithSalts = {};

  for (const [k, v] of Object.entries(claims)) {
    claimsWithSalts[k] = {
      value: String(v ?? ""),
      salt: generateSalt(),
    };
  }

  const rootHash = computeCredentialRootHash(claimsWithSalts);

  const vc = {
    "@context": [
      "https://www.w3.org/2018/credentials/v1",
      "https://schema.org",
      "https://w3id.org/security/suites/ed25519-2020/v1"
    ],
    type: ["VerifiableCredential", credType, "SaltedClaimsCredential"],
    issuer: issuerDid,
    issuanceDate,
    expirationDate: expiresAt ? new Date(Number(expiresAt) * 1000).toISOString() : null,
    credentialSubject: {
      id: holderDid,
      saltedClaims: claimsWithSalts,
    },
    credentialHash: rootHash,
  };

  return {
    vc,
    rootHash,
  };
}

export function createSelectivePresentation(vc, disclosedKeys, options = {}) {
  const saltedClaims = vc.credentialSubject?.saltedClaims || {};
  const allKeys = Object.keys(saltedClaims).sort();

  const presentedClaims = {};
  const blindedHashes = {};

  for (const key of allKeys) {
    const claim = saltedClaims[key];
    if (disclosedKeys.includes(key)) {
      
      presentedClaims[key] = {
        value: claim.value,
        salt: claim.salt,
        disclosed: true,
      };
    } else {
      
      const claimHash = computeClaimHash(key, claim.value, claim.salt);
      blindedHashes[key] = claimHash;
    }
  }

  const now = Date.now();
  const ttlMinutes = options.expiresInMinutes || 15; 
  const expirationTimestamp = now + ttlMinutes * 60 * 1000;
  const nonce = options.nonce || ethers.hexlify(ethers.randomBytes(16));
  const audience = options.audience || "PUBLIC_VERIFIER";

  const presentationPayload = {
    vcHash: vc.credentialHash,
    holder: vc.credentialSubject?.id,
    timestamp: now,
    expiresAt: expirationTimestamp,
    nonce,
    audience,
    disclosedKeys: disclosedKeys.sort(),
  };

  return {
    presentationPayload,
    presentedClaims,
    blindedHashes,
    allKeys,
    expirationTimestamp,
    nonce,
    audience,
  };
}

export function verifySelectiveDisclosure(presentation) {
  const { presentedClaims = {}, blindedHashes = {}, allKeys = [], vcHash } = presentation;

  const sortedKeys = [...allKeys].sort();
  const reconstructedHashes = [];

  for (const key of sortedKeys) {
    if (presentedClaims[key] && presentedClaims[key].disclosed) {
      
      const item = presentedClaims[key];
      const h = computeClaimHash(key, item.value, item.salt);
      reconstructedHashes.push(h);
    } else if (blindedHashes[key]) {
      
      reconstructedHashes.push(blindedHashes[key]);
    } else {
      throw new Error(`Thiếu cam kết băm cho thuộc tính: ${key}`);
    }
  }

  const combined = reconstructedHashes.join("");
  const calculatedRootHash = ethers.keccak256(ethers.toUtf8Bytes(combined));

  const isHashValid = calculatedRootHash.toLowerCase() === vcHash.toLowerCase();

  return {
    isValid: isHashValid,
    calculatedRootHash,
    expectedRootHash: vcHash,
  };
}
