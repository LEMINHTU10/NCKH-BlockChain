import { network } from "hardhat";

async function main() {
  console.log(" Bắt đầu đo lường Gas Cost cho các thao tác chính...\n");

  const { ethers } = await network.create();
  const [deployer, issuer, holder, verifier] = await ethers.getSigners();
  const gasData: { Hành_động: string; Gas_sử_dụng: string }[] = [];

  async function recordGas(actionName: string, tx: any) {
    const receipt = await tx.wait();
    gasData.push({
      Hành_động: actionName,
      Gas_sử_dụng: receipt.gasUsed.toString(),
    });
  }

  console.log("Đang đo: Deploy DIDRegistry...");
  const didRegistry = await ethers.deployContract("DIDRegistry");
  await recordGas("Deploy DIDRegistry", didRegistry.deploymentTransaction());

  console.log("Đang đo: Deploy CredentialRegistry...");
  const credRegistry = await ethers.deployContract("CredentialRegistry");
  await recordGas("Deploy CredentialRegistry", credRegistry.deploymentTransaction());

  console.log("Đang đo: Deploy IdentityVerifier...");
  const didAddress = await didRegistry.getAddress();
  const credAddress = await credRegistry.getAddress();
  const identityVerifier = await ethers.deployContract("IdentityVerifier", [didAddress, credAddress]);
  await recordGas("Deploy IdentityVerifier", identityVerifier.deploymentTransaction());

  console.log("Đang đo: Đăng ký DID...");
  const registerTx = await didRegistry.connect(holder).registerDID("pk_test_123", "https://example.com/did");
  await recordGas("Đăng ký DID (Holder)", registerTx);

  console.log("Đang đo: Cấp quyền Issuer...");
  const authorizeTx = await credRegistry.connect(deployer).authorizeIssuer(issuer.address);
  await recordGas("Cấp quyền Issuer (Owner)", authorizeTx);

  console.log("Đang đo: Cấp chứng chỉ...");
  const credHash = ethers.id("Credential Data 123");
  const expireDate = Math.floor(Date.now() / 1000) + 3600; 
  const issueTx = await credRegistry.connect(issuer).issueCredential(holder.address, credHash, "Student ID", expireDate);
  await recordGas("Cấp chứng chỉ (Issuer)", issueTx);

  console.log("Đang đo: Xác minh danh tính...");
  const verifyTx = await identityVerifier.connect(verifier).verifyIdentity(holder.address, credHash);
  await recordGas("Xác minh danh tính (Verifier)", verifyTx);

  console.log("Đang đo: Thu hồi chứng chỉ...");
  const revokeTx = await credRegistry.connect(issuer).revokeCredential(credHash);
  await recordGas("Thu hồi chứng chỉ (Issuer)", revokeTx);

  console.log("\n================ KẾT QUẢ ĐO GAS COST ================\n");
  console.table(gasData);
  console.log("\n(Bạn có thể sao chép bảng trên vào báo cáo nghiên cứu)\n");
}

main().catch((error) => {
  console.error("Lỗi:", error);
  process.exitCode = 1;
});
