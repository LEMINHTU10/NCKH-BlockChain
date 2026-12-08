import { network } from "hardhat";
import * as os from "os";

function calcStats(values: number[]) {
  const n = values.length;
  const total = values.reduce((a, b) => a + b, 0);
  const mean = total / n;
  const sorted = [...values].sort((a, b) => a - b);
  const median = n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];
  const min = sorted[0];
  const max = sorted[n - 1];
  const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (n > 1 ? n - 1 : 1);
  const stdDev = Math.sqrt(variance);
  return { total, mean, median, min, max, stdDev };
}

function buildBinaryMerkleRoot(ethers: any, leaves: string[]): string {
  let current = leaves.map((h) => h.toLowerCase());
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = i + 1 < current.length ? current[i + 1] : current[i];
      next.push(ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [left, right]).toLowerCase());
    }
    current = next;
  }
  return current[0];
}

async function main() {
  const { ethers } = await (network as any).create();

  const cpus = os.cpus();
  const cpuModel = cpus.length > 0 ? cpus[0].model.trim() : "Unknown CPU";
  const ramGb = (os.totalmem() / (1024 ** 3)).toFixed(1);

  console.log("=================================================================");
  console.log(" DO LUONG HIEU NANG HE THONG (LATENCY & CRYPTO BENCHMARK)");
  console.log("=================================================================");
  console.log(`Phan cung : ${cpuModel} | ${cpus.length} threads | RAM ${ramGb} GB`);
  console.log(`Moi truong: Node ${process.version} | OS: ${os.type()} ${os.release()}`);
  console.log("Cau hinh  : Solidity 0.8.20 | EVM: berlin | Optimizer: 200 runs\n");

  const [deployer, issuer, holder] = await ethers.getSigners();

  const CredentialRegistry = await ethers.getContractFactory("CredentialRegistry");
  const credentialRegistry = await CredentialRegistry.deploy();
  await credentialRegistry.waitForDeployment();
  await credentialRegistry.connect(deployer).authorizeIssuer(issuer.address);

  const NUM_TX = 50;
  const txLatencies: number[] = [];
  const credentialType = "UniversityDegree";
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;

  for (let i = 0; i < NUM_TX; i++) {
    const credentialHash = ethers.id(`BangTotNghiep_${i}`);
    const t0 = performance.now();
    const tx = await credentialRegistry.connect(issuer).issueCredential(
      holder.address,
      credentialHash,
      credentialType,
      expiresAt
    );
    await tx.wait();
    txLatencies.push(performance.now() - t0);
  }

  const txStats = calcStats(txLatencies);

  const NUM_CRYPTO = 100;
  const cryptoLatencies: number[] = [];
  const sampleFields = [
    ["studentName", "Le Minh Tu"],
    ["studentId", "0405369"],
    ["major", "Cong nghe Thong tin"],
    ["gpa", "3.85"],
    ["classification", "Xuat sac"],
    ["graduationYear", "2026"],
    ["dateOfBirth", "2002-05-15"],
    ["nationalId", "001202012345"],
  ];

  for (let i = 0; i < NUM_CRYPTO; i++) {
    const t0 = performance.now();
    const leaves = sampleFields
      .slice()
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => {
        const salt = ethers.hexlify(ethers.randomBytes(32));
        return ethers.keccak256(ethers.toUtf8Bytes(`${k}:${v}:${salt}`));
      });
    buildBinaryMerkleRoot(ethers, leaves);
    cryptoLatencies.push(performance.now() - t0);
  }

  const cryptoStats = calcStats(cryptoLatencies);

  console.log("--- 1. HIEU NANG GIAO DICH ON-CHAIN (issueCredential) ---");
  console.table([
    { Chi_so: "So lan lap (Samples)", Gia_tri: `${NUM_TX} giao dich` },
    { Chi_so: "Tong thoi gian", Gia_tri: `${txStats.total.toFixed(2)} ms` },
    { Chi_so: "Trung binh (Mean)", Gia_tri: `${txStats.mean.toFixed(2)} ms / tx` },
    { Chi_so: "Do lech chuan (Std Dev)", Gia_tri: `${txStats.stdDev.toFixed(2)} ms` },
    { Chi_so: "Trung vi (Median)", Gia_tri: `${txStats.median.toFixed(2)} ms` },
    { Chi_so: "Nho nhat (Min)", Gia_tri: `${txStats.min.toFixed(2)} ms` },
    { Chi_so: "Lon nhat (Max)", Gia_tri: `${txStats.max.toFixed(2)} ms` },
  ]);

  console.log("\n--- 2. HIEU NANG MAT MA OFF-CHAIN (8 Salted Claims + Binary Merkle Tree) ---");
  console.table([
    { Chi_so: "So lan lap (Samples)", Gia_tri: `${NUM_CRYPTO} lan` },
    { Chi_so: "Trung binh (Mean)", Gia_tri: `${cryptoStats.mean.toFixed(3)} ms` },
    { Chi_so: "Do lech chuan (Std Dev)", Gia_tri: `${cryptoStats.stdDev.toFixed(3)} ms` },
    { Chi_so: "Trung vi (Median)", Gia_tri: `${cryptoStats.median.toFixed(3)} ms` },
    { Chi_so: "Nho nhat (Min)", Gia_tri: `${cryptoStats.min.toFixed(3)} ms` },
    { Chi_so: "Lon nhat (Max)", Gia_tri: `${cryptoStats.max.toFixed(3)} ms` },
  ]);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
