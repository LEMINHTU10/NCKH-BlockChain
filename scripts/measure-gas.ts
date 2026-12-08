import { network } from "hardhat";
import * as os from "os";

async function main() {
  console.log("=================================================================");
  console.log(" DO LUONG CHI PHI GAS (GAS COST BENCHMARK)");
  console.log("=================================================================");
  console.log(`Moi truong: Node ${process.version} | OS: ${os.type()} ${os.release()} (${os.arch()})`);
  console.log("Cau hinh  : Solidity 0.8.20 | EVM: berlin | Optimizer: enabled (200 runs)\n");

  const { ethers } = await network.create();
  const [deployer, issuer, holder, verifier] = await ethers.getSigners();
  const gasData: { Thao_tac: string; Ham_thuc_thi: string; Gas_su_dung: string }[] = [];

  async function recordGas(actionName: string, fnName: string, tx: any) {
    const receipt = await tx.wait();
    gasData.push({
      Thao_tac: actionName,
      Ham_thuc_thi: fnName,
      Gas_su_dung: receipt.gasUsed.toString(),
    });
  }

  const didRegistry = await ethers.deployContract("DIDRegistry");
  await recordGas("Deploy DIDRegistry", "constructor()", didRegistry.deploymentTransaction());

  const credRegistry = await ethers.deployContract("CredentialRegistry");
  await recordGas("Deploy CredentialRegistry", "constructor()", credRegistry.deploymentTransaction());

  const didAddress = await didRegistry.getAddress();
  const credAddress = await credRegistry.getAddress();
  const identityVerifier = await ethers.deployContract("IdentityVerifier", [didAddress, credAddress]);
  await recordGas("Deploy IdentityVerifier", "constructor(did, cred)", identityVerifier.deploymentTransaction());

  const registerTx = await didRegistry.connect(holder).registerDID("pk_test_123", "https://example.com/did");
  await recordGas("Dang ky DID (Holder)", "registerDID()", registerTx);

  const authorizeTx = await credRegistry.connect(deployer).authorizeIssuer(issuer.address);
  await recordGas("Cap quyen Issuer (Owner)", "authorizeIssuer()", authorizeTx);

  const credHash = ethers.id("Credential Data 123");
  const expireDate = Math.floor(Date.now() / 1000) + 3600;
  const issueTx = await credRegistry.connect(issuer).issueCredential(holder.address, credHash, "BachelorDegree", expireDate);
  await recordGas("Cap chung chi (Issuer)", "issueCredential()", issueTx);

  const verifyTx = await identityVerifier.connect(verifier).verifyIdentity(holder.address, credHash);
  await recordGas("Xac minh + Audit Log (Verifier)", "verifyIdentity()", verifyTx);

  const [readValid] = await credRegistry.connect(verifier).verifyCredential(credHash);
  gasData.push({
    Thao_tac: `Xac minh chi doc (${readValid ? "hop le" : "loi"})`,
    Ham_thuc_thi: "verifyCredential() [view]",
    Gas_su_dung: "0",
  });

  const revokeTx = await credRegistry.connect(issuer).revokeCredential(credHash);
  await recordGas("Thu hoi chung chi (Issuer)", "revokeCredential()", revokeTx);

  console.log("================ KET QUA DO GAS COST ================\n");
  console.table(gasData);
}

main().catch((error) => {
  console.error("Loi:", error);
  process.exitCode = 1;
});
