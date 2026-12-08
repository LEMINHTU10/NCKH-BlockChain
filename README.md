# Hệ thống Quản lý Danh tính Phân tán (DID System)

Dự án Nghiên cứu Khoa học (NCKH) xây dựng **Hệ thống Quản lý Danh tính và Văn bằng Số** dựa trên công nghệ **Blockchain (Ethereum/Ganache)** và mô hình **Danh tính Phi tập trung (DID - Decentralized Identifiers)** theo chuẩn W3C.

## 🧑‍💻 Các Thành viên Phát triển
| Thành viên | Vai trò |
|---|---|
| **Lê Minh Tú** | Viết Smart Contract & Hardhat Tests |
| **Nguyễn Xuân Vinh** | Tích hợp Backend (Web3/Ethers.js) & Hardhat Scripts |
| **Lương Hà Minh Anh** | Phát triển Frontend (React.js, Vite, Tailwind CSS) |
| **Nguyễn Lương An** | Đóng gói Docker & Triển khai môi trường ảo hóa (Ubuntu) |
| **Ngô Duy Mạnh** | Cấu hình Mạng (Ganache), Đánh giá Hiệu năng & Bảo mật |

---

## 1. Tổng quan Kiến trúc Hệ thống

Hệ thống triển khai mô hình **3 nhà** (Issuer — Holder — Verifier) theo tiêu chuẩn **W3C Verifiable Credentials Data Model 2.0** (`https://www.w3.org/ns/credentials/v2`):

```
┌────────────────────────────────────────────────────────┐
│          BLOCKCHAIN (Ganache / Ethereum)                │
│  ┌─────────────┐  ┌──────────────────┐  ┌───────────┐ │
│  │ DIDRegistry │  │CredentialRegistry│  │ Identity  │ │
│  │  (DID Docs) │  │  (VC Hashes,     │  │ Verifier  │ │
│  │             │  │   Revocation)    │  │(Audit Log)│ │
│  └─────────────┘  └──────────────────┘  └───────────┘ │
└────────────────────────────┬───────────────────────────┘
                             │
   ┌─────────────────────────┼──────────────────────────┐
   ▼                         ▼                          ▼
🏛️ ISSUER PORTAL         👨‍🎓 HOLDER WALLET         🏢 VERIFIER PORTAL
(Trường Đại học)          (Ví Sinh viên)           (Doanh nghiệp)
- Phát hành bằng cấp     - Quản lý DID           - Xác minh bằng cấp
- Thu hồi bằng cấp       - Nhận & lưu bằng       - Không cần Gas
- Kiểm tra phân quyền    - Tạo VP & mã QR        - Audit Log on-chain
```

### Smart Contracts đã triển khai trên Ganache:
| Contract | Địa chỉ | Chức năng |
|---|---|---|
| `DIDRegistry.sol` | `0x9880870932A37d54aa77cbb217736DE4D7ABD7f1` | Đăng ký, cập nhật, hủy DID Document on-chain |
| `CredentialRegistry.sol` | `0x64841DEb1F215A615780946584DC89007Ab38A5F` | Phát hành, xác minh, thu hồi VC Hash on-chain |
| `IdentityVerifier.sol` | `0x1DC558C063E92fc8923b42d1b10D96e6370787cc` | Xác minh danh tính tổng hợp & Ghi Audit Log |

---

## 2. Phân vai trò các Tài khoản Ví (Ganache)

| Ganache Index | MetaMask | Địa chỉ | Vai trò | Quyền hạn |
|:---:|:---:|:---|:---|:---|
| 0 | `tester` | `0x3b1a1548BB15aFE1b1983DC4beF2605531C13d7A` | 👑 **Owner / Bộ GD&ĐT** (Deployer) | Cấp phép/thu hồi quyền cho Trường ĐH |
| 2 | `issuer` | `0x66DDCE608B67a5341d6F788d72A5b0E5AA9c4adc` | 🎓 **Issuer / Trường Đại học** | Phát hành & Thu hồi bằng cấp |
| 3 | `Holder` | `0x1d7115cEbE5a4ce1124686D237E2875fd762c582` | 👨‍🎓 **Holder / Sinh viên** | Lưu trữ & Xuất trình bằng cấp |
| 4 | `Verifier` | `0x28b480917ff142dB660581E58f09E4D622376C42` | 🏢 **Verifier / Doanh nghiệp** | Xác minh bằng cấp |
| 5 | — | `0x70CCE7f09E31eB297A6b56b527Dd18b9948DB9eD` | 🎓 Issuer dự phòng | Phát hành & Thu hồi bằng cấp |

---

## 3. Các Tính năng Chính

### ✅ Đã hoàn thành:
| # | Tính năng | Trạng thái |
|---|---|:---:|
| 1 | Đăng ký & quản lý DID Document on-chain | ✅ |
| 2 | Phát hành Verifiable Credential (VC) lên Blockchain | ✅ |
| 3 | Phân quyền Issuer (chỉ Trường ĐH được cấp phép mới phát hành được) | ✅ |
| 4 | Thu hồi bằng cấp real-time on-chain (Revocation) | ✅ |
| 5 | Ví sinh viên: Xem, quản lý và chia sẻ bằng cấp | ✅ |
| 6 | Xác minh bằng cấp on-chain (IdentityVerifier) | ✅ |
| 7 | Ghi Audit Log xác minh on-chain (tùy chọn opt-in, mặc định tắt theo Luật 91/2025/QH15) | ✅ |
| 8 | **Tiết lộ có chọn lọc (Salted Binary Merkle Tree Selective Disclosure)** | ✅ |
| 9 | **Chữ ký số của Nhà trường (Issuer EIP-191 Proof) trên tệp VC chuẩn W3C VC 2.0** | ✅ |
| 10 | **Chống phát lại 3 lớp (TTL + Lưu Nonce đã dùng + Đối chiếu Audience — SEC-02 & SEC-06)** | ✅ |

---

## 4. Cơ chế Khoa học Trọng tâm (Chi tiết)

### 4.1 🔐 Tiết lộ có chọn lọc (Salted Binary Merkle Selective Disclosure)

> **Ý nghĩa NCKH:** Sinh viên chứng minh "Đã tốt nghiệp Xuất sắc ngành CNTT" mà **không lộ** giá trị GPA, Số CCCD, Ngày sinh hay thông tin nhạy cảm cho nhà tuyển dụng. Hệ thống sử dụng **Salted Hash Commitment kết hợp Cây Merkle nhị phân (Binary Merkle Tree)** — Verifier biết tên trường bị ẩn thông qua mã băm cam kết nhưng không thể biết giá trị thực.

#### Quy trình Toán học (4 bước):

**Bước 1 — Khởi tạo Salted Claims & Cây Merkle nhị phân (Trường ĐH — Issuer):**
```
Với mỗi thuộc tính i (studentName, gpa, nationalId...):
  salt_i = randomBytes(32)  ← Muối ngẫu nhiên 256-bit
  leaf_i = keccak256("attributeName:value:salt_i")

Sắp xếp leaf_i theo thứ tự bảng chữ cái của khóa → 8 lá [L0..L7]
Dựng Binary Merkle Tree (4 tầng):
  node = solidityPackedKeccak256(["bytes32", "bytes32"], [left, right])
→ merkleRoot (vcHash) được ký số bởi Issuer (EIP-191) và neo bất biến lên CredentialRegistry.sol
```

**Bước 2 — Ký số Nhà trường (Issuer Proof — W3C VC 2.0):**
```
Issuer ký số cam kết VC bằng khóa riêng MetaMask:
  issuerSignature = signMessage({ credentialHash, issuer, holder, validFrom, validUntil, type })
→ Đính kèm trường proof (EthereumPersonalSignature2021) vào tệp VC JSON.
```

**Bước 3 — Sinh Selective Presentation (Sinh viên — Holder):**
```
Trường được phép tiết lộ (VD: studentName, major, classification):
  → Gửi kèm (value, salt) và đường dẫn Merkle Proof (3 bước cho cây 8 lá)

Trường cần che giấu (VD: gpa, nationalId, dateOfBirth):
  → Chỉ gửi leafHash (Salted Blind Hash Commitment)
  → Verifier KHÔNG có cách nào biết giá trị thực
```

**Bước 4 — Xác minh 4 tầng (Doanh nghiệp — Verifier):**
```
[1] Schema, TTL, Nonce & Audience:
    - Kiểm tra expiresAt > Date.now() (chống phát lại sau TTL - SEC-02)
    - Đối chiếu audience khớp với đơn vị xác minh (SEC-06b)
    - Kiểm tra nonce chưa từng tồn tại trong bộ nhớ usedNonces (chống phát lại trong TTL - SEC-06a)
[2] Chữ ký mật mã kép (Holder + Issuer):
    - Xác minh chữ ký EIP-191 của Sinh viên trên VP
    - Xác minh chữ ký EIP-191 của Nhà trường trên VC
[3] Tái lập Cây Merkle nhị phân & Merkle Proof:
    - Tái lập các nút lá từ (value, salt) + blindedHashes → dựng lại Binary Merkle Root
    - Xác minh từng đường dẫn Merkle Proof cho các thuộc tính công khai
    - So sánh calculatedRoot == vcHash
[4] Đối chiếu Smart Contract on-chain (chế độ chỉ đọc — 0 gas):
    - Kiểm tra vcHash tồn tại, chưa bị thu hồi (isRevoked == false), đúng Holder & khớp Issuer
    - Ghi nhận nonce vào usedNonces; Audit Log on-chain mặc định tắt để bảo vệ quyền riêng tư (Luật 91/2025/QH15)
```

#### 4 Tầng Bảo mật Chống làm giả & Chống phát lại:
| Tầng | Cơ chế | Phát hiện khi |
|---|---|---|
| **1 — Anti-Replay 3 lớp** | TTL (`expiresAt`) + `usedNonces` + `audience` | Phát lại sau TTL (SEC-02), phát lại trong TTL (SEC-06a), sai đơn vị nhận (SEC-06b) |
| **2 — Chữ ký số kép (ECDSA EIP-191)** | `ethers.verifyMessage` cho cả Holder và Issuer | VP bị sửa đổi hoặc giả mạo chữ ký Nhà trường |
| **3 — Binary Merkle Tree + Salted Hash** | Dựng lại cây nhị phân & xác minh Merkle Proof | Bất kỳ thuộc tính ẩn/hiện bị sửa dù chỉ 1 ký tự (SEC-03) |
| **4 — Smart Contract on-chain** | Đối chiếu `vcHash`, `issuer`, `isRevoked` (0 gas) | Văn bằng không tồn tại hoặc đã bị Nhà trường thu hồi |

---

### 4.2 ⏱️ Mã QR Chống Tấn công Phát lại (Time-Bound & One-Time Anti-Replay VP)

> **Vấn đề bảo mật:** Kẻ gian có thể chụp trộm mã QR VP của sinh viên (kể cả khi vẫn còn trong thời hạn 15 phút TTL) và tái sử dụng lại tại cùng doanh nghiệp hoặc mang sang nộp cho doanh nghiệp khác.

#### Cơ chế chống phát lại (3 lớp đã cài đặt đầy đủ ở cả Holder và Verifier):
- **Lớp 1 — Thời hạn sống động (`expiresAt` / TTL):** Từ chối tức thì khi `Date.now() > expiresAt` (SEC-02).
- **Lớp 2 — Lưu vết Nonce đã sử dụng (`usedNonces` — One-Time Use):** Verifier lưu tập các `nonce` 128-bit đã xác minh thành công; mọi hành vi gửi lại cùng VP trong thời hạn TTL bị chặn 100% (SEC-06a).
- **Lớp 3 — Khóa đối tượng nhận (`audience` Binding):** Verifier đối chiếu `vp.audience` với định danh đơn vị đang xác minh; nếu khác nhau sẽ từ chối ngay (SEC-06b).

---

## 5. Dữ liệu Thực nghiệm (Bộ số liệu thống nhất)

**Cấu hình môi trường đo:**
- **Phần cứng:** Intel Core i9-14900HX (32 threads), RAM 15.7 GB
- **Hệ điều hành & Runtime:** Windows 11 (Windows_NT 10.0.26200 x64), Node.js `v25.8.1`
- **Trình biên dịch Smart Contract:** Solidity `0.8.20`, EVM target `berlin`, Optimizer `enabled (200 runs)`
- **Bộ kiểm thử tự động (`npx hardhat test`):** **51/51 passing** (`741 ms`)

### 5.1 Chi phí Gas thực tế (`scripts/measure-gas.ts`)
| Thao tác nghiệp vụ | Hàm thực thi | Chi phí Gas thực tế |
|---|---|---:|
| Triển khai hợp đồng định danh | `DIDRegistry.constructor()` | `925,056 gas` |
| Triển khai hợp đồng văn bằng | `CredentialRegistry.constructor()` | `918,177 gas` |
| Triển khai hợp đồng xác minh | `IdentityVerifier.constructor()` | `840,423 gas` |
| Sinh viên đăng ký DID | `registerDID()` | `284,676 gas` |
| Cấp quyền Nhà trường (Owner) | `authorizeIssuer()` | `47,288 gas` |
| Cấp phát văn bằng (có `expiresAt`) | `issueCredential()` | `208,837 gas` |
| Cấp phát văn bằng (vô thời hạn `expiresAt = 0`) | `issueCredential()` | `188,867 gas` |
| Doanh nghiệp xác minh (mặc định chỉ đọc) | `verifyCredential()` (`view`) | `0 gas` |
| Doanh nghiệp xác minh + ghi Audit Log (tùy chọn) | `verifyIdentity()` | `237,268 gas` |
| Nhà trường thu hồi văn bằng | `revokeCredential()` | `47,979 gas` |

### 5.2 Hiệu năng xử lý & độ trễ (`scripts/measure-performance.ts`)
| Tác vụ đo lường | Số lần lặp | Trung bình (Mean) | Độ lệch chuẩn (Std Dev) | Trung vị (Median) | Min / Max |
|---|---:|---:|---:|---:|---:|
| Giao dịch `issueCredential()` (EVM cục bộ automining) | 50 tx | `5.22 ms/tx` | `1.24 ms` | `5.42 ms` | `2.13 / 9.26 ms` |
| Khởi tạo 8 Salted Claims + Binary Merkle Tree (4 tầng) | 100 lần | `0.579 ms` | `0.363 ms` | `0.358 ms` | `0.240 / 2.119 ms` |

> *Ghi chú khoa học:* Độ trễ `5.22 ms/tx` phản ánh chi phí xử lý trên nút EVM cục bộ ở chế độ automining; trên mạng chuỗi khối liên minh hoặc công khai thực tế, thời gian xác nhận cuối cùng sẽ phụ thuộc vào chu kỳ tạo khối (block time) của mạng lưới.

### 5.3 Kết quả kiểm thử bảo mật (`scripts/test_advanced_features.ts` & `scripts/simulate-replay-attack.ts`)
| Mã kiểm thử | Kịch bản tấn công | Kết quả |
|---|---|---|
| **SEC-01** | Phát lại Raw Signed TX trên mạng EVM | **Bị chặn 100%** (EVM `Nonce too low`) |
| **SEC-02** | Phát lại VP sau khi hết hạn TTL | **Bị chặn 100%** (`expiresAt` expired) |
| **SEC-03** | Chỉnh sửa thuộc tính công khai / ẩn trong VP | **Bị chặn 100%** (Binary Merkle Proof & Root sai lệch) |
| **SEC-06a** | Phát lại VP trong thời hạn TTL 15 phút | **Bị chặn 100%** (Trùng `nonce` trong `usedNonces`) |
| **SEC-06b** | Dùng VP cấp cho đơn vị A nộp cho đơn vị B | **Bị chặn 100%** (Sai `audience`) |
| **ISSUER-SIG** | Giả mạo chữ ký số Nhà trường trên tệp VC | **Bị chặn 100%** (Khôi phục chữ ký không khớp Issuer) |

---

## 6. Cấu trúc Thư mục Dự án

```
NCKH-BlockChain/
├── contracts/                       # Smart Contracts Solidity
│   ├── DIDRegistry.sol              # Quản lý DID Document
│   ├── CredentialRegistry.sol       # Quản lý Vòng đời VC (Phát hành, Thu hồi)
│   └── IdentityVerifier.sol         # Xác minh Danh tính + Ghi Audit Log
├── scripts/
│   ├── deploy.ts                    # Triển khai & Cấp quyền Issuer tự động
│   ├── test_advanced_features.ts    # Kịch bản thực nghiệm khoa học (đo lường)
│   ├── measure-gas.ts               # Đo lường tiêu thụ Gas
│   └── measure-performance.ts       # Đo lường hiệu năng hệ thống
├── did-frontend/
│   └── src/
│       ├── pages/
│       │   ├── IssuerPage.jsx       # Cổng Trường Đại học (Phát hành & Thu hồi)
│       │   ├── HolderPage.jsx       # Ví Sinh viên (Quản lý & Xuất trình VP)
│       │   └── VerifierPage.jsx     # Cổng Doanh nghiệp (Xác minh bằng cấp)
│       └── utils/
│           ├── contracts.js         # ABI & Địa chỉ Smart Contract
│           ├── web3.js              # Kết nối MetaMask & Provider
│           └── selectiveDisclosure.js  # Module Mật mã Tiết lộ có chọn lọc
├── hardhat.config.ts                # Cấu hình Hardhat & Danh sách Tài khoản Ganache
├── docker-compose.yml               # Cấu hình Docker toàn bộ hệ thống
└── deploy.sh                        # Script khởi động tự động
```

---

## 7. Yêu cầu Hệ thống & Cài đặt

### Cài đặt Development (Không Docker):
```bash
# 1. Clone và cài đặt dependencies
git clone https://github.com/LEMINHTU10/NCKH-BlockChain.git
cd NCKH-BlockChain
npm install
cd did-frontend && npm install && cd ..

# 2. Mở Ganache Desktop (port 7545)

# 3. Deploy Smart Contracts (tự động cấp quyền Issuer)
npx hardhat run scripts/deploy.ts --network ganache

# 4. Khởi động Frontend
cd did-frontend
npm run dev
# → Truy cập http://localhost:5173
```

### Cài đặt Production (Docker):
```bash
# Linux/Ubuntu:
sudo ./deploy.sh

# Windows (PowerShell):
docker-compose up -d
```

---

## 8. Chạy Thực nghiệm Khoa học

```bash
# Chạy kịch bản đo lường đầy đủ (Selective Disclosure + Anti-Replay Attack Test)
npx hardhat run scripts/test_advanced_features.ts --network ganache

# Chỉ đo lường Gas tiêu thụ
npx hardhat run scripts/measure-gas.ts --network ganache

# Đo lường hiệu năng tổng thể
npx hardhat run scripts/measure-performance.ts --network ganache
```

---

## 9. Quy trình Demo Đầy đủ cho Hội đồng NCKH

```
1. Mở Ganache → Khởi động ứng dụng → Kết nối MetaMask

2. [Trường ĐH — Tab Issuer — Ví issuer 0x66DD...]
   → Điền thông tin sinh viên: Tên, GPA, CCCD, Ngày sinh...
   → Bấm "Phát hành VC với Bảo mật Salted Claims"
   → Xác nhận giao dịch MetaMask

3. [Sinh viên — Tab Holder — Ví Holder 0x1d71...]
   → Bấm vào bằng cấp vừa nhận
   → Chọn chế độ "💼 Ứng tuyển việc làm"
     (Chỉ mở Tên, Ngành, Xếp loại — Ẩn GPA, CCCD, Ngày sinh)
   → Đặt thời hạn sống: 5 phút | Nhập đơn vị: "FPT Software"
   → Bấm "Ký số & Xuất trình Mã QR (VP)" → Sao chép VP JSON

4. [Doanh nghiệp — Tab Verifier — Ví Verifier hoặc Khách]
   → Dán VP JSON vào ô nhập
   → Bấm "Xác thực Danh tính"
   → Kết quả:
     ✅ HỢP LỆ — Lê Minh Tú | CNTT | Xuất sắc | 2026
     🔒 GPA: [Ẩn an toàn]
     🔒 CCCD: [Ẩn an toàn]
     🔒 Ngày sinh: [Ẩn an toàn]

5. [Demo Chống làm giả] Sửa một ký tự bất kỳ trong VP JSON
   → Bấm Xác thực lại → "❌ Phát hiện giả mạo"

6. [Demo Hết hạn] Đợi 5 phút sau khi tạo VP → Dán lại VP
   → "❌ Mã xuất trình (VP) đã HẾT HẠN"
```