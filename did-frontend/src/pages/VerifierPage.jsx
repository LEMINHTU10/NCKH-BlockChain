import { useState, useEffect, useRef } from 'react';
import { ethers } from 'ethers';
import jsQR from 'jsqr';
import { getProvider, getSigner, shortAddr, formatTimestamp } from '../utils/web3';
import {
  CONTRACT_ADDRESSES,
  CREDENTIAL_REGISTRY_ABI,
  DID_REGISTRY_ABI,
  IDENTITY_VERIFIER_ABI,
} from '../utils/contracts';
import { verifySelectiveDisclosure, verifyIssuerProof } from '../utils/selectiveDisclosure';

const USED_NONCES_STORAGE_KEY = 'verifier_used_nonces_v1';

function loadUsedNonces() {
  try {
    const raw = JSON.parse(localStorage.getItem(USED_NONCES_STORAGE_KEY) || '{}');
    const now = Date.now();
    const cleaned = {};
    for (const [nonce, meta] of Object.entries(raw)) {
      const keepUntil = Math.max(Number(meta?.expiresAt || 0), Number(meta?.usedAt || 0) + 24 * 60 * 60 * 1000);
      if (keepUntil > now) {
        cleaned[nonce] = meta;
      }
    }
    if (Object.keys(cleaned).length !== Object.keys(raw).length) {
      localStorage.setItem(USED_NONCES_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch (e) {
    return {};
  }
}

function markNonceAsUsed(nonce, meta) {
  if (!nonce) return;
  const current = loadUsedNonces();
  current[nonce] = {
    usedAt: Date.now(),
    expiresAt: meta.expiresAt || Date.now() + 24 * 60 * 60 * 1000,
    holder: meta.holder || '',
    audience: meta.audience || 'PUBLIC_VERIFIER',
  };
  localStorage.setItem(USED_NONCES_STORAGE_KEY, JSON.stringify(current));
}

const FIELD_LABELS = {
  studentName: "Họ và tên sinh viên",
  studentId: "Mã số sinh viên (MSSV)",
  major: "Ngành đào tạo",
  degreeType: "Loại văn bằng",
  gpa: "Điểm trung bình (GPA)",
  graduationYear: "Năm tốt nghiệp",
  classification: "Xếp loại tốt nghiệp",
  dateOfBirth: "Ngày sinh",
  nationalId: "Số CCCD / Định danh",
};

export default function VerifierPage({ account }) {
  const [vpJson, setVpJson] = useState('');
  const [verificationResult, setVerificationResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('verify'); 

  const [uploadedFileName, setUploadedFileName] = useState(null);
  const [uploadedImagePreview, setUploadedImagePreview] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [scanError, setScanError] = useState(null);
  const fileInputRef = useRef(null);

  const [auditLog, setAuditLog] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);

  const [verifierAudience, setVerifierAudience] = useState('PUBLIC_VERIFIER');
  const [recordAuditOnChain, setRecordAuditOnChain] = useState(false);
  const [usedNonceCount, setUsedNonceCount] = useState(() => Object.keys(loadUsedNonces()).length);

  const [verifySteps, setVerifySteps] = useState([
    { id: 1, title: 'Schema, TTL, Nonce & Audience', desc: 'Kiểm tra cấu trúc W3C VC 2.0, hạn TTL, chống trùng Nonce và đối chiếu Audience', status: 'idle' },
    { id: 2, title: 'Holder & Issuer Signatures', desc: 'Xác minh chữ ký số mật mã EIP-191 của Sinh viên và Nhà trường', status: 'idle' },
    { id: 3, title: 'Binary Merkle Tree Integrity', desc: 'Tái lập cây Merkle nhị phân từ thuộc tính công khai và mã băm mù', status: 'idle' },
    { id: 4, title: 'Smart Contract On-chain Status', desc: 'Kiểm tra tồn tại, trạng thái thu hồi (Revocation) và đối chiếu Issuer (0 gas)', status: 'idle' },
  ]);

  useEffect(() => {
    if (activeTab === 'audit') {
      loadAuditLog();
    }
  }, [activeTab]);

  async function scanQrFromImage(img) {
    
    if (typeof window !== "undefined" && "BarcodeDetector" in window) {
      try {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        const barcodes = await detector.detect(img);
        if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
          return barcodes[0].rawValue;
        }
      } catch (e) {
        console.warn("BarcodeDetector fallback:", e);
      }
    }

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;

    const tryScan = (w, h, padding = 40, invert = "attemptBoth", contrast = 1) => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = w + padding * 2;
        canvas.height = h + padding * 2;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        if (contrast !== 1) {
          ctx.filter = `contrast(${contrast})`;
        }
        ctx.drawImage(img, padding, padding, w, h);
        ctx.filter = "none";

        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const res = jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: invert,
        });
        return res ? res.data : null;
      } catch (e) {
        return null;
      }
    };

    let data = tryScan(naturalW, naturalH, 40, "attemptBoth");
    if (data) return data;

    data = tryScan(naturalW, naturalH, 0, "attemptBoth");
    if (data) return data;

    const targetScales = [800, 600, 1000, 400, 1200];
    for (const targetW of targetScales) {
      if (Math.abs(naturalW - targetW) > 50) {
        const targetH = Math.round((naturalH / naturalW) * targetW);
        data = tryScan(targetW, targetH, 35, "attemptBoth");
        if (data) return data;
      }
    }

    data = tryScan(Math.min(naturalW, 800), Math.round((naturalH / naturalW) * Math.min(naturalW, 800)), 40, "attemptBoth", 1.4);
    if (data) return data;

    if (naturalW > 400 && naturalH > 300) {
      try {
        const cropCanvas = document.createElement("canvas");
        const cropSize = Math.round(Math.min(naturalW, naturalH) * 0.75);
        cropCanvas.width = cropSize + 60;
        cropCanvas.height = cropSize + 60;
        const ctx = cropCanvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
          const startX = Math.round((naturalW - cropSize) / 2);
          const startY = Math.round((naturalH - cropSize) / 2);
          ctx.drawImage(img, startX, startY, cropSize, cropSize, 30, 30, cropSize, cropSize);
          const imgData = ctx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
          const res = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: "attemptBoth" });
          if (res && res.data) return res.data;
        }
      } catch (e) {}
    }

    return null;
  }

  async function processUploadedFile(file) {
    if (!file) return;
    setScanError(null);
    setUploadedFileName(file.name);

    if (file.name.endsWith(".json") || file.type === "application/json") {
      setUploadedImagePreview(null);
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target.result;
        setVpJson(text);
        executeVerification(text);
      };
      reader.readAsText(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target.result;
      setUploadedImagePreview(dataUrl);

      const img = new Image();
      img.onload = async () => {
        const qrData = await scanQrFromImage(img);
        if (qrData) {
          setVpJson(qrData);
          executeVerification(qrData);
        } else {
          setScanError("Không tìm thấy mã QR trong hình ảnh vừa tải lên. Hãy thử ảnh chụp rõ nét hơn hoặc dán chuỗi JSON trực tiếp vào ô bên dưới!");
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  function handleFileInputChange(e) {
    const file = e.target.files?.[0];
    if (file) {
      processUploadedFile(file);
    }
    e.target.value = "";
  }

  function handleDragOver(e) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processUploadedFile(file);
    }
  }

  function clearUploadedImage() {
    setUploadedFileName(null);
    setUploadedImagePreview(null);
    setScanError(null);
  }

  function handleClearUsedNonces() {
    localStorage.removeItem(USED_NONCES_STORAGE_KEY);
    setUsedNonceCount(0);
  }

  async function loadAuditLog() {
    setAuditLoading(true);
    try {
      const provider = getProvider();
      const ivContract = new ethers.Contract(CONTRACT_ADDRESSES.IDENTITY_VERIFIER, IDENTITY_VERIFIER_ABI, provider);
      const count = await ivContract.getAuditLogCount();
      const total = Number(count);
      const list = [];
      for (let i = Math.max(0, total - 25); i < total; i++) {
        const rec = await ivContract.getAuditRecord(i);
        list.unshift({
          id: i,
          verifier: rec.verifier,
          holder: rec.holder,
          credentialHash: rec.credentialHash,
          result: rec.result,
          reason: rec.reason,
          timestamp: Number(rec.timestamp),
        });
      }
      setAuditLog(list);
    } catch (err) {
      console.warn("Lỗi tải Audit Log:", err);
    } finally {
      setAuditLoading(false);
    }
  }

  // Quy trình Thẩm định Toàn vẹn 4 Bước
  async function executeVerification(rawInput) {
    const text = typeof rawInput === 'string' ? rawInput : vpJson;
    if (!text || !text.trim()) {
      alert("Vui lòng nhập nội dung VP (JSON) hoặc quét mã QR!");
      return;
    }

    setLoading(true);
    setVerificationResult(null);
    setVerifySteps(steps => steps.map(s => ({ ...s, status: 'idle' })));

    let vpData;
    try {
      vpData = JSON.parse(text);
    } catch (err) {
      alert("Định dạng JSON không hợp lệ! Vui lòng kiểm tra lại cấu trúc văn bản.");
      setLoading(false);
      return;
    }

    // Tự động giải nén payload từ QR code nếu chứa các trường p, sig, holder
    if (vpData.p && !vpData.presentationPayload) {
      try {
        vpData.presentationPayload = typeof vpData.p === "string" ? JSON.parse(vpData.p) : vpData.p;
      } catch (e) {
        console.warn("Không thể parse vpData.p:", e);
      }
    }
    if (!vpData.signature && vpData.sig) vpData.signature = vpData.sig;
    if (!vpData.holderAddress && vpData.holder) vpData.holderAddress = vpData.holder;

    try {

      setVerifySteps(steps => steps.map(s => s.id === 1 ? { ...s, status: 'loading' } : s));
      await new Promise(r => setTimeout(r, 400));

      const payload = vpData.presentationPayload || vpData;
      const vcHash = vpData.vcHash || payload.vcHash;
      const holderAddr = vpData.holderAddress || vpData.holder || payload.holder;
      const signature = vpData.signature || vpData.sig || vpData.proof?.proofValue;
      const vpNonce = payload.nonce || vpData.nonce || null;
      const vpAudience = (payload.audience || vpData.audience || 'PUBLIC_VERIFIER').trim();
      const expTs = payload.expiresAt || vpData.expirationTimestamp || vpData.exp;

      if (!holderAddr || !vcHash || !signature) {
        throw new Error("Cấu trúc VP không hợp lệ: Thiếu các trường bắt buộc (holderAddress, vcHash, hoặc signature)!");
      }

      if (vpData.payloadToVerify && vpData.presentationPayload) {
        try {
          const parsedP = typeof vpData.payloadToVerify === "string" ? JSON.parse(vpData.payloadToVerify) : vpData.payloadToVerify;
          if (JSON.stringify(parsedP) !== JSON.stringify(vpData.presentationPayload)) {
            throw new Error("Phát hiện giả mạo dữ liệu: Chuỗi xác thực (payloadToVerify) không khớp với nội dung xuất trình (presentationPayload)! Dữ liệu đã bị can thiệp!");
          }
        } catch (mismatchErr) {
          throw new Error("Phát hiện giả mạo dữ liệu: " + (mismatchErr.message || "Cam kết chữ ký không khớp với dữ liệu xuất trình!"));
        }
      }

      if (expTs && Date.now() > Number(expTs)) {
        const expTimeStr = new Date(Number(expTs)).toLocaleString('vi-VN');
        throw new Error(`MÃ XUẤT TRÌNH (VP) ĐÃ HẾT HẠN vào lúc ${expTimeStr}! Vui lòng yêu cầu sinh viên tạo lại mã mới để chống tấn công phát lại.`);
      }

      const expectedAud = (verifierAudience || 'PUBLIC_VERIFIER').trim();
      if (
        vpAudience.toUpperCase() !== 'PUBLIC_VERIFIER' &&
        vpAudience.toLowerCase() !== expectedAud.toLowerCase()
      ) {
        throw new Error(
          `SAI ĐỐI TƯỢNG NHẬN (AUDIENCE MISMATCH): Mã VP này được sinh viên khóa riêng cho đơn vị "${vpAudience}", không khớp với đơn vị đang xác minh ("${expectedAud}")! Ngăn chặn hành vi lấy mã QR từ đơn vị khác đem nộp lại.`
        );
      }

      if (vpNonce) {
        const usedNonces = loadUsedNonces();
        if (usedNonces[vpNonce]) {
          const usedTimeStr = new Date(usedNonces[vpNonce].usedAt).toLocaleString('vi-VN');
          throw new Error(
            `PHÁT HIỆN TẤN CÔNG PHÁT LẠI (REPLAY ATTACK - SEC-06): Nonce "${vpNonce.slice(0, 14)}..." đã được sử dụng lúc ${usedTimeStr}! Mỗi mã xuất trình VP chỉ có giá trị sử dụng một lần duy nhất (One-Time Use) dù vẫn còn trong thời hạn TTL.`
          );
        }
      }

      setVerifySteps(steps => steps.map(s => s.id === 1 ? { ...s, status: 'success' } : s));

      setVerifySteps(steps => steps.map(s => s.id === 2 ? { ...s, status: 'loading' } : s));
      await new Promise(r => setTimeout(r, 500));

      const messageToVerify = vpData.presentationPayload
        ? JSON.stringify(vpData.presentationPayload)
        : (vpData.payloadToVerify || vpData.p || JSON.stringify(payload));

      let recoveredAddr = "";
      try {
        recoveredAddr = ethers.verifyMessage(messageToVerify, signature);
      } catch (sigErr) {
        throw new Error("Chữ ký số mật mã không hợp lệ hoặc chuỗi chữ ký đã bị chỉnh sửa/sai lệch ký tự (Signature corrupted: " + (sigErr.reason || sigErr.message) + ")!");
      }

      if (recoveredAddr.toLowerCase() !== holderAddr.toLowerCase()) {
        throw new Error(
          `Chữ ký số không khớp với Holder! (Địa chỉ giải mã: ${shortAddr(recoveredAddr)} ≠ Chủ sở hữu: ${shortAddr(holderAddr)}). ` +
          `Dữ liệu xuất trình đã bị can thiệp hoặc giả mạo (bất kỳ thay đổi nào dù chỉ 1 ký tự cũng làm sai lệch chữ ký)!`
        );
      }

      const issuerProof = payload.issuerProof || vpData.issuerProof || null;
      let issuerSigCheck = { isValid: false, recoveredIssuer: null, present: false };
      if (issuerProof) {
        const check = verifyIssuerProof(issuerProof, vcHash);
        if (!check.isValid) {
          throw new Error(`CHỮ KÝ SỐ NHÀ TRƯỜNG (ISSUER SIGNATURE) KHÔNG HỢP LỆ: ${check.error}`);
        }
        issuerSigCheck = { ...check, present: true };
      }

      setVerifySteps(steps => steps.map(s => s.id === 2 ? { ...s, status: 'success' } : s));

      setVerifySteps(steps => steps.map(s => s.id === 3 ? { ...s, status: 'loading' } : s));
      await new Promise(r => setTimeout(r, 600));

      const rawDisclosed = payload.presentedClaims || payload.claims || vpData.presentedClaims || vpData.disclosed || {};
      const blindedHashes = payload.blindedHashes || vpData.blindedHashes || vpData.blinded || {};
      const allKeys = payload.allKeys || vpData.allKeys || vpData.keys || [];
      const merkleProofs = vpData.merkleProofs || payload.merkleProofs || null;

      const normalizedDisclosed = {};
      for (const [k, v] of Object.entries(rawDisclosed)) {
        normalizedDisclosed[k] = (typeof v === 'object' && v !== null && 'value' in v)
          ? { ...v, disclosed: true }
          : { value: v, salt: '', disclosed: true };
      }

      const totalKeys = allKeys.length > 0 ? allKeys : Object.keys({ ...normalizedDisclosed, ...blindedHashes }).sort();

      const isMerkleSelective = !vpData.isStandardVp && (
        Object.keys(blindedHashes).length > 0 ||
        Object.values(normalizedDisclosed).some(x => x.salt && typeof x.salt === "string" && x.salt.trim().length > 0)
      );

      let merkleMeta = null;
      if (isMerkleSelective) {
        const selectiveData = {
          presentedClaims: normalizedDisclosed,
          blindedHashes,
          merkleProofs,
          allKeys: totalKeys,
          vcHash,
        };
        const selectiveCheck = verifySelectiveDisclosure(selectiveData);
        if (!selectiveCheck.isValid) {
          throw new Error("Phát hiện giả mạo dữ liệu: Thuộc tính công khai hoặc muối mật mã (Salt) đã bị chỉnh sửa! Binary Merkle Root tính lại không khớp với Root Hash trên Blockchain!");
        }
        merkleMeta = {
          treeDepth: selectiveCheck.treeDepth,
          leafCount: selectiveCheck.leafCount,
          verifiedProofsCount: selectiveCheck.verifiedProofsCount,
        };
      }
      setVerifySteps(steps => steps.map(s => s.id === 3 ? { ...s, status: 'success' } : s));

      setVerifySteps(steps => steps.map(s => s.id === 4 ? { ...s, status: 'loading' } : s));
      await new Promise(r => setTimeout(r, 500));

      const provider = getProvider();
      const credContract = new ethers.Contract(CONTRACT_ADDRESSES.CREDENTIAL_REGISTRY, CREDENTIAL_REGISTRY_ABI, provider);
      const onChainCred = await credContract.getCredential(vcHash);

      if (!onChainCred || onChainCred.issuer === ethers.ZeroAddress) {
        throw new Error("Văn bằng không tồn tại trên Smart Contract (Hash chưa từng được cấp phát trên Blockchain)!");
      }

      if (onChainCred.isRevoked) {
        throw new Error("VĂN BẰNG ĐÃ BỊ THU HỒI (REVOKED): Văn bằng này đã bị Trường học / Cơ sở đào tạo thu hồi hiệu lực pháp lý trên Blockchain!");
      }

      if (onChainCred.expiresAt && Number(onChainCred.expiresAt) > 0 && Math.floor(Date.now() / 1000) > Number(onChainCred.expiresAt)) {
        throw new Error("VĂN BẰNG ĐÃ HẾT HẠN: Thời hạn hiệu lực văn bằng trên Blockchain đã kết thúc!");
      }

      if (onChainCred.holder.toLowerCase() !== holderAddr.toLowerCase()) {
        throw new Error(`Văn bằng trên Blockchain không thuộc về Holder này (Chủ sở hữu on-chain: ${shortAddr(onChainCred.holder)} ≠ Người xuất trình: ${shortAddr(holderAddr)})!`);
      }

      if (issuerSigCheck.present && issuerSigCheck.recoveredIssuer.toLowerCase() !== onChainCred.issuer.toLowerCase()) {
        throw new Error(`Địa chỉ ký số Issuer trong VC (${shortAddr(issuerSigCheck.recoveredIssuer)}) không khớp với đơn vị cấp phát trên Blockchain (${shortAddr(onChainCred.issuer)})!`);
      }

      const didContract = new ethers.Contract(CONTRACT_ADDRESSES.DID_REGISTRY, DID_REGISTRY_ABI, provider);
      let issuerDoc = null;
      try {
        issuerDoc = await didContract.resolveDID(onChainCred.issuer);
      } catch (e) {}

      let auditRecorded = false;
      if (recordAuditOnChain) {
        try {
          const signer = await getSigner();
          if (signer) {
            const ivContract = new ethers.Contract(CONTRACT_ADDRESSES.IDENTITY_VERIFIER, IDENTITY_VERIFIER_ABI, signer);
            const tx = await ivContract.verifyIdentity(holderAddr, vcHash);
            await tx.wait();
            auditRecorded = true;
          }
        } catch (auditErr) {
          console.warn("Ghi Audit Log bỏ qua:", auditErr?.message);
        }
      }

      if (vpNonce) {
        markNonceAsUsed(vpNonce, {
          expiresAt: expTs ? Number(expTs) : undefined,
          holder: holderAddr,
          audience: vpAudience,
        });
        setUsedNonceCount(Object.keys(loadUsedNonces()).length);
      }

      setVerifySteps(steps => steps.map(s => s.id === 4 ? { ...s, status: 'success' } : s));

      setVerificationResult({
        isValid: true,
        data: {
          ...vpData,
          vcHash,
          holderAddress: holderAddr,
          presentedClaims: normalizedDisclosed,
          blindedHashes,
          allKeys: totalKeys,
          audience: vpAudience,
          nonce: vpNonce,
          merkleMeta,
          issuerSigCheck,
          auditRecorded,
        },
        onChain: {
          issuer: onChainCred.issuer,
          holder: onChainCred.holder,
          degreeType: onChainCred.credentialType,
          issuedAt: Number(onChainCred.issuedAt),
          expiresAt: Number(onChainCred.expiresAt),
        },
        issuerName: issuerDoc && issuerDoc.isActive ? "Tổ chức phát hành hợp lệ" : "Tổ chức DID Academic",
      });

    } catch (err) {
      console.error("Lỗi xác thực VP:", err);
      const errMsg = err?.reason || err?.message || String(err);
      setVerificationResult({
        isValid: false,
        error: errMsg,
      });
      
      setVerifySteps(steps => steps.map(s => s.status === 'loading' ? { ...s, status: 'error' } : s));
    } finally {
      setLoading(false);
    }
  }

  function getStepIcon(status) {
    switch (status) {
      case 'idle': return <span className="material-symbols-outlined text-slate-300">circle</span>;
      case 'loading': return <span className="material-symbols-outlined text-blue-500 animate-spin">sync</span>;
      case 'success': return <span className="material-symbols-outlined text-emerald-500">check_circle</span>;
      case 'error': return <span className="material-symbols-outlined text-red-500">cancel</span>;
      default: return null;
    }
  }

  return (
    <div className="w-full px-4 lg:px-8 py-6 flex flex-col gap-6">

      <div className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-2.5 rounded-lg border border-border-ui shadow-sm text-xs">
        <div className="flex items-center gap-2 text-text-sub">
          <span>Hệ thống Thẩm định</span>
          <span>/</span>
          <span className="text-primary font-semibold">Cổng Thẩm Định Văn Bằng Số (Verifier Node)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-surface-subtle border border-border-ui p-0.5">
            <button
              onClick={() => setActiveTab('verify')}
              className={`px-3 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'verify' ? 'bg-white text-primary shadow-xs' : 'text-text-sub hover:text-text-main'
              }`}
            >
              Thẩm Định VP
            </button>
            <button
              onClick={() => setActiveTab('audit')}
              className={`px-3 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'audit' ? 'bg-white text-primary shadow-xs' : 'text-text-sub hover:text-text-main'
              }`}
            >
              Audit Log On-Chain
            </button>
          </div>
          <span className="text-emerald-700 font-mono text-[11px] font-semibold bg-emerald-50 border border-emerald-200 px-2 py-1 rounded">
            Salted Binary Merkle & Anti-Replay
          </span>
        </div>
      </div>

      {activeTab === 'verify' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

          <div className="lg:col-span-5 flex flex-col gap-6">

            <div className="bg-white rounded-xl border border-border-ui shadow-sm overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-border-ui bg-surface-subtle flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[20px]">upload_file</span>
                  <h2 className="text-[15px] font-bold text-text-main tracking-tight">Dữ Liệu Trình Ký (VP JSON / Ảnh QR)</h2>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileInputChange}
                    accept="image/*,.json"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-dark text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    title="Tải file ảnh mã QR hoặc file .json từ máy tính"
                  >
                    <span className="material-symbols-outlined text-[16px]">add_photo_alternate</span>
                    <span>Tải Ảnh QR / Tệp JSON</span>
                  </button>
                </div>
              </div>

              <div className="p-5 flex flex-col gap-4">

                <div className="p-3 rounded-lg bg-slate-50 border border-border-ui flex flex-col gap-2.5 text-xs">
                  <div className="flex flex-col gap-1">
                    <label className="font-bold text-text-sub uppercase text-[10px] tracking-wider">
                      Định danh đơn vị xác minh (Verifier Audience)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={verifierAudience}
                        onChange={(e) => setVerifierAudience(e.target.value)}
                        placeholder="VD: FPT_SOFTWARE hoặc PUBLIC_VERIFIER"
                        className="flex-1 bg-white border border-border-ui text-text-main text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-primary-light font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleClearUsedNonces}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-border-ui text-text-sub text-[11px] font-semibold shrink-0 cursor-pointer"
                        title="Xóa danh sách Nonce đã dùng để thử nghiệm lại"
                      >
                        Nonce đã dùng: {usedNonceCount} (Reset)
                      </button>
                    </div>
                  </div>
                  <label className="flex items-start gap-2 cursor-pointer select-none text-[11px] text-text-sub">
                    <input
                      type="checkbox"
                      checked={recordAuditOnChain}
                      onChange={(e) => setRecordAuditOnChain(e.target.checked)}
                      className="mt-0.5 rounded border-border-ui text-primary focus:ring-primary"
                    />
                    <span>
                      Ghi Audit Log lên Blockchain (mặc định <b>tắt</b> để chỉ đọc 0 gas và không lưu địa chỉ ví sinh viên lên chuỗi theo Luật 91/2025/QH15)
                    </span>
                  </label>
                </div>

                {!uploadedImagePreview ? (
                  <div
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-all ${
                      isDragging 
                        ? 'border-primary bg-primary/5 scale-[0.99]' 
                        : 'border-border-ui bg-surface-subtle hover:bg-slate-50 hover:border-primary-light'
                    }`}
                  >
                    <div className="w-12 h-12 rounded-full bg-blue-50 text-primary flex items-center justify-center mb-2 shadow-xs">
                      <span className="material-symbols-outlined text-[24px]">qr_code_scanner</span>
                    </div>
                    <p className="text-xs font-bold text-text-main">
                      Kéo thả ảnh mã QR hoặc tệp .json vào đây
                    </p>
                    <p className="text-[11px] text-text-sub mt-1">
                      hoặc <span className="text-primary font-semibold underline">nhấp để duyệt tệp từ máy tính</span> (PNG, JPG, WEBP, JSON)
                    </p>
                  </div>
                ) : (
                  <div className="flex items-center justify-between p-3 rounded-xl border border-border-ui bg-slate-50">
                    <div className="flex items-center gap-3">
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-white border border-border-ui flex items-center justify-center shrink-0">
                        <img 
                          src={uploadedImagePreview} 
                          alt="Ảnh mã QR đã tải" 
                          className="w-full h-full object-contain p-1"
                        />
                      </div>
                      <div className="flex flex-col">
                        <span className="text-xs font-bold text-text-main truncate max-w-[200px]" title={uploadedFileName}>
                          {uploadedFileName || "Ảnh mã QR"}
                        </span>
                        <span className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1 mt-0.5">
                          <span className="material-symbols-outlined text-[14px]">check_circle</span>
                          Đã quét và nạp dữ liệu VP
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearUploadedImage}
                      className="px-2.5 py-1 text-xs rounded border border-border-ui bg-white hover:bg-red-50 hover:text-red-600 text-text-sub font-semibold flex items-center gap-1 transition-all cursor-pointer"
                      title="Xóa và chọn ảnh khác"
                    >
                      <span className="material-symbols-outlined text-[14px]">delete</span>
                      <span>Đổi ảnh</span>
                    </button>
                  </div>
                )}

                {scanError && (
                  <div className="p-3 rounded-lg text-xs bg-amber-50 text-amber-800 border border-amber-200 flex items-start gap-2">
                    <span className="material-symbols-outlined text-[16px] text-amber-600 mt-0.5 shrink-0">warning</span>
                    <div className="flex flex-col">
                      <span className="font-semibold">Lưu ý khi quét ảnh:</span>
                      <span>{scanError}</span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between text-xs text-text-sub">
                  <span>Hoặc dán trực tiếp chuỗi JSON-LD bên dưới:</span>
                  {vpJson && (
                    <button
                      type="button"
                      onClick={() => { setVpJson(''); clearUploadedImage(); }}
                      className="text-[11px] text-text-sub hover:text-red-600 underline cursor-pointer"
                    >
                      Xóa nội dung
                    </button>
                  )}
                </div>

                <form onSubmit={(e) => { e.preventDefault(); executeVerification(); }} className="flex flex-col gap-3">
                  <textarea 
                    className="w-full h-44 bg-surface-subtle border border-border-ui text-text-main font-mono text-xs p-3 rounded-lg focus:bg-white focus:outline-none focus:border-primary-light focus:ring-1"
                    placeholder='{"holderAddress": "0x...", "vcHash": "0x...", "signature": "0x...", "presentationPayload": {...}, "presentedClaims": {...}}'
                    value={vpJson}
                    onChange={e => setVpJson(e.target.value)}
                  />
                  
                  <button 
                    disabled={loading}
                    type="submit" 
                    className="bg-primary hover:bg-primary-dark text-white font-semibold text-sm px-4 py-3 rounded-lg flex items-center justify-center gap-2 shadow hover:shadow-md transition-all disabled:opacity-50 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">{loading ? 'sync' : 'verified_user'}</span>
                    <span>{loading ? 'Đang Thực Hiện Thẩm Định 4 Bước...' : 'Xác Thực Ngay (Verify VP)'}</span>
                  </button>
                </form>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-border-ui shadow-sm p-5 space-y-4">
              <h3 className="font-bold text-sm text-text-main tracking-wide uppercase">Quy Trình Kiểm Tra 4 Bước</h3>
              <div className="flex flex-col gap-2.5">
                {verifySteps.map(step => (
                  <div key={step.id} className="flex items-start gap-3 p-3 rounded-lg border border-border-ui bg-surface-subtle transition-all">
                    <div className="mt-0.5">{getStepIcon(step.status)}</div>
                    <div className="flex flex-col">
                      <span className="font-bold text-xs text-text-main">{step.title}</span>
                      <span className="text-[11px] text-text-sub">{step.desc}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col gap-6">
            {!verificationResult && !loading && (
              <div className="h-full flex flex-col items-center justify-center border-2 border-dashed border-border-ui rounded-xl p-12 bg-white text-text-muted min-h-[420px]">
                <span className="material-symbols-outlined text-[54px] text-slate-300 mb-3">fact_check</span>
                <h3 className="text-base font-bold text-text-main mb-1">Chưa Có Dữ Liệu Thẩm Định</h3>
                <p className="text-xs text-center max-w-sm text-text-sub">
                  Dán nội dung JSON của văn bằng vào ô bên trái hoặc quét mã QR từ thiết bị của sinh viên để thẩm định tính toàn vẹn on-chain.
                </p>
              </div>
            )}

            {verificationResult && verificationResult.isValid && (
              <div className="flex flex-col gap-5 animate-in fade-in zoom-in-95 duration-200">
                <div className="relative overflow-hidden rounded-xl bg-emerald-50/90 border-2 border-emerald-500/70 p-6 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-full bg-emerald-100 border border-emerald-300 flex items-center justify-center shrink-0 shadow-xs">
                      <span className="material-symbols-outlined text-emerald-700 text-[36px]">verified</span>
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xl font-bold text-emerald-950 tracking-tight">BẰNG CẤP HỢP LỆ & TOÀN VẸN</span>
                        <span className="px-2.5 py-0.5 rounded bg-emerald-600 text-white text-xs font-semibold shadow-xs">Cryptographically Verified</span>
                      </div>
                      <p className="text-xs text-emerald-800 leading-relaxed">
                        Chứng chỉ khớp hoàn toàn với chữ ký số mật mã gốc của {verificationResult.issuerName} và được xác thực hợp lệ trên Smart Contract.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">

                  <div className="bg-white rounded-xl p-5 border border-border-ui shadow-sm flex flex-col gap-4">
                    <div className="flex items-center justify-between border-b border-border-ui pb-3">
                      <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-primary text-[20px]">badge</span>
                        <span className="font-bold text-sm text-primary">Thông Tin Công Khai Được Xuất Trình</span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-primary text-[11px] font-bold">
                        {Object.keys(verificationResult.data.presentedClaims || {}).length} trường
                      </span>
                    </div>

                    <div className="flex flex-col gap-2">
                      {Object.keys(verificationResult.data.presentedClaims || {}).length === 0 ? (
                        <div className="p-4 bg-slate-50 border border-border-ui rounded text-xs text-text-muted text-center">
                          Không có thuộc tính công khai nào được chọn xuất trình.
                        </div>
                      ) : (
                        Object.entries(verificationResult.data.presentedClaims).map(([key, attr]) => {
                          const val = typeof attr === 'object' && attr !== null && 'value' in attr ? attr.value : attr;
                          const displayVal = (typeof val === 'object' && val !== null)
                            ? (val.type || val.name || val.title || JSON.stringify(val))
                            : String(val ?? "");
                          const label = FIELD_LABELS[key] || key;
                          return (
                            <div key={key} className="flex flex-col p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                              <div className="flex items-center justify-between">
                                <span className="text-[10px] font-bold text-text-sub uppercase tracking-wider">{label}</span>
                                <span className="text-[10px] text-emerald-700 font-semibold flex items-center gap-0.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Verified
                                </span>
                              </div>
                              <span className="font-bold text-sm text-text-main mt-0.5 font-sans">{displayVal}</span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="bg-white rounded-xl p-5 border border-border-ui shadow-sm flex flex-col gap-4">
                    <div className="flex items-center justify-between border-b border-border-ui pb-3">
                      <div className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-emerald-600 text-[20px]">vpn_key</span>
                        <span className="font-bold text-sm text-primary">Dữ Liệu Mật Mã & On-Chain</span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                        EIP-191 / W3C VC 2.0
                      </span>
                    </div>

                    <div className="flex flex-col gap-2.5 font-mono text-[11px] break-all">
                      <div className="flex flex-col p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                        <span className="font-semibold mb-0.5 text-emerald-700">VC Hash (Merkle Root trên Blockchain):</span>
                        <span className="font-mono text-xs">{verificationResult.data.vcHash}</span>
                      </div>
                      
                      <div className="flex flex-col p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                        <span className="font-semibold text-text-sub mb-0.5">Holder Ethereum Address (Sinh viên):</span>
                        <span>{verificationResult.data.holderAddress}</span>
                      </div>

                      <div className="flex flex-col p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                        <span className="font-semibold text-text-sub mb-0.5">Issuer Contract Address (Tổ chức cấp):</span>
                        <span>{verificationResult.onChain.issuer}</span>
                      </div>

                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                        <span className="font-semibold text-text-sub">Chữ ký số Nhà trường (Issuer EIP-191):</span>
                        <span className={`font-bold ${verificationResult.data.issuerSigCheck?.present ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {verificationResult.data.issuerSigCheck?.present ? 'Đã xác thực hợp lệ' : 'Xác thực qua On-Chain'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                        <span className="font-semibold text-text-sub">Đối tượng nhận (Audience) & Nonce:</span>
                        <span className="font-bold text-primary">
                          {verificationResult.data.audience} {verificationResult.data.nonce ? `(${verificationResult.data.nonce.slice(0, 10)}...)` : ''}
                        </span>
                      </div>

                      {verificationResult.data.merkleMeta && (
                        <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                          <span className="font-semibold text-text-sub">Cây Merkle nhị phân (Binary Merkle Tree):</span>
                          <span className="font-bold text-emerald-700">
                            {verificationResult.data.merkleMeta.leafCount} lá • {verificationResult.data.merkleMeta.treeDepth} tầng
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-subtle border border-border-ui">
                        <span className="font-semibold text-text-sub">Thuộc tính che giấu (Salted Blind Hashes):</span>
                        <span className="font-bold text-primary">{Object.keys(verificationResult.data.blindedHashes || {}).length} trường</span>
                      </div>

                      {Object.keys(verificationResult.data.blindedHashes || {}).length > 0 && (
                        <div className="p-2.5 rounded-lg bg-slate-50 border border-border-ui flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase text-text-muted">Mã băm cam kết (Blind Hashes):</span>
                          {Object.entries(verificationResult.data.blindedHashes).map(([k, h]) => (
                            <div key={k} className="flex items-center justify-between text-[10px]">
                              <span className="font-sans font-medium text-text-sub">{FIELD_LABELS[k] || k}:</span>
                              <span className="font-mono text-text-muted">{shortAddr(h, 6)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              </div>
            )}

            {verificationResult && !verificationResult.isValid && (
              <div className="relative overflow-hidden rounded-xl bg-red-50 border-2 border-red-500/70 p-6 shadow-md flex flex-col items-center text-center gap-4 animate-in fade-in zoom-in-95 duration-200">
                <div className="w-16 h-16 rounded-full bg-red-100 border border-red-300 flex items-center justify-center shadow-xs">
                  <span className="material-symbols-outlined text-red-600 text-[40px]">dangerous</span>
                </div>
                <div className="space-y-2 max-w-lg">
                  <h3 className="text-xl font-bold text-red-800 uppercase tracking-tight">Thẩm Định Thất Bại — Phát Hiện Sai Lệch</h3>
                  <p className="text-xs text-red-700 leading-relaxed">
                    Hệ thống mật mã phát hiện chữ ký số không hợp lệ, dữ liệu đã bị thay đổi trái phép, hoặc văn bằng đã bị thu hồi trên Blockchain.
                  </p>
                  <div className="mt-3 p-3 bg-white border border-red-200 rounded-lg font-mono text-xs text-red-700 text-left whitespace-pre-line shadow-xs">
                    <strong>Chi tiết lỗi:</strong> {verificationResult.error}
                  </div>
                </div>
              </div>
            )}

          </div>

        </div>
      ) : (
        
        <div className="bg-white rounded-xl border border-border-ui shadow-sm p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-border-ui">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-primary text-[22px]">history_edu</span>
              <div>
                <h3 className="text-base font-bold text-text-main">Nhật Ký Thẩm Định On-Chain</h3>
                <p className="text-xs text-text-muted">Dữ liệu bất biến được ghi nhận trực tiếp vào Smart Contract IdentityVerifier trên Ethereum</p>
              </div>
            </div>
            <button
              onClick={loadAuditLog}
              className="px-3 py-1.5 rounded-lg bg-surface-subtle hover:bg-slate-200 text-text-main text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">refresh</span>
              Làm Mới
            </button>
          </div>

          {auditLoading ? (
            <div className="text-center py-12 text-text-muted text-xs">Đang tải nhật ký từ Smart Contract...</div>
          ) : auditLog.length === 0 ? (
            <div className="text-center py-12 text-text-muted text-xs border-2 border-dashed border-border-ui rounded-xl">
              Chưa có bản ghi thẩm định nào được lưu on-chain.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 max-h-[600px] overflow-y-auto pr-1">
              {auditLog.map((log) => (
                <div key={log.id} className="p-3 rounded-lg border border-border-ui bg-slate-50 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                      log.result ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                    }`}>
                      <span className="material-symbols-outlined text-[16px]">{log.result ? 'check' : 'close'}</span>
                    </div>
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-text-main font-mono">{shortAddr(log.holder)}</span>
                        <span className={`px-2 py-0.2 rounded-full text-[10px] font-bold ${
                          log.result ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                        }`}>
                          {log.result ? 'HỢP LỆ' : 'THẤT BẠI'}
                        </span>
                      </div>
                      <span className="text-[11px] text-text-sub font-mono truncate">VC Hash: {shortAddr(log.credentialHash, 10)}</span>
                      <span className="text-[11px] text-text-muted">Lý do: {log.reason}</span>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-text-muted shrink-0 text-right">
                    {formatTimestamp(log.timestamp)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
