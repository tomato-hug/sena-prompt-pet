//! Pure-Rust, zero-dependency cryptographic verifier for Tauri v2 / Minisign (`.pub` & `.sig`),
//! RFC 8032 Ed25519 (strict canonical `S < L`), RFC 7693 BLAKE2b-512, and RFC 6234 SHA-256/SHA-512.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    InvalidBase64,
    InvalidPublicKeyFormat,
    InvalidSignatureFormat,
    UnsupportedAlgorithm,
    KeyIdMismatch,
    NonCanonicalScalar,
    InvalidCurvePoint,
    SignatureMismatch,
    TrustedCommentSignatureMismatch,
}

impl std::fmt::Display for VerifyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidBase64 => write!(f, "签名或公钥 Base64 编码格式无效"),
            Self::InvalidPublicKeyFormat => write!(f, "更新公钥 Minisign 格式无效"),
            Self::InvalidSignatureFormat => write!(f, "更新包 .sig 签名结构无效"),
            Self::UnsupportedAlgorithm => write!(f, "不支持的签名算法标识"),
            Self::KeyIdMismatch => write!(f, "更新包签名 Key ID 与内置公钥不匹配"),
            Self::NonCanonicalScalar => write!(f, "拒绝非规范 Ed25519 标量 (S >= L)"),
            Self::InvalidCurvePoint => write!(f, "无效的 Ed25519 曲线点编码"),
            Self::SignatureMismatch => write!(f, "更新包 Ed25519 数字签名校验失败（文件可能被篡改）"),
            Self::TrustedCommentSignatureMismatch => {
                write!(f, "更新包 Trusted Comment 全局签名校验失败")
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MinisignPublicKey {
    pub key_id: [u8; 8],
    pub public_key: [u8; 32],
}

// ============================================================================
// 1. RFC 4648 Standard Base64 Decoder
// ============================================================================
pub fn base64_decode(input: &str) -> Result<Vec<u8>, VerifyError> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() {
        return Ok(Vec::new());
    }
    if clean.len() % 4 != 0 {
        return Err(VerifyError::InvalidBase64);
    }
    let val = |c: u8| -> Result<u8, VerifyError> {
        match c {
            b'A'..=b'Z' => Ok(c - b'A'),
            b'a'..=b'z' => Ok(c - b'a' + 26),
            b'0'..=b'9' => Ok(c - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(VerifyError::InvalidBase64),
        }
    };

    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for (chunk_idx, chunk) in clean.chunks_exact(4).enumerate() {
        let is_last = (chunk_idx + 1) * 4 == clean.len();
        let pad = if chunk[3] == b'=' {
            if !is_last {
                return Err(VerifyError::InvalidBase64);
            }
            if chunk[2] == b'=' { 2 } else { 1 }
        } else {
            if chunk[2] == b'=' {
                return Err(VerifyError::InvalidBase64);
            }
            0
        };
        let a = val(chunk[0])? as u32;
        let b = val(chunk[1])? as u32;
        let c = if pad >= 2 { 0 } else { val(chunk[2])? as u32 };
        let d = if pad >= 1 { 0 } else { val(chunk[3])? as u32 };
        let triple = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((triple >> 16) & 0xFF) as u8);
        if pad < 2 {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if pad < 1 {
            out.push((triple & 0xFF) as u8);
        }
    }
    Ok(out)
}

// ============================================================================
// 2. RFC 6234 SHA-256 & SHA-512
// ============================================================================
pub fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut padded = data.to_vec();
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for block in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        for (dst, add) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *dst = dst.wrapping_add(add);
        }
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn sha512_chunks(chunks: &[&[u8]]) -> [u8; 64] {
    const K: [u64; 80] = [
        0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc,
        0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118,
        0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
        0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694,
        0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65,
        0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
        0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4,
        0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x06ca6351e003826f, 0x142929670a0e6e70,
        0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
        0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b,
        0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30,
        0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
        0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8,
        0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3,
        0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
        0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b,
        0xca273eceea26619c, 0xd186b8c721c0c207, 0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178,
        0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b,
        0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c,
        0x4cc5d4becb3e42b6, 0x597f299cfc657e2a, 0x5fcb6fab3ad6faec, 0x6c44198c4a475817,
    ];
    let mut h: [u64; 8] = [
        0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
        0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
    ];
    let total_len: usize = chunks.iter().map(|c| c.len()).sum();
    let mut msg = Vec::with_capacity(total_len + 144);
    for c in chunks {
        msg.extend_from_slice(c);
    }
    let bit_len = (total_len as u128) * 8;
    msg.push(0x80);
    while (msg.len() % 128) != 112 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for block in msg.chunks_exact(128) {
        let mut w = [0u64; 80];
        for i in 0..16 {
            let mut b = [0u8; 8];
            b.copy_from_slice(&block[i * 8..i * 8 + 8]);
            w[i] = u64::from_be_bytes(b);
        }
        for i in 16..80 {
            let s0 = w[i - 15].rotate_right(1) ^ w[i - 15].rotate_right(8) ^ (w[i - 15] >> 7);
            let s1 = w[i - 2].rotate_right(19) ^ w[i - 2].rotate_right(61) ^ (w[i - 2] >> 6);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..80 {
            let s1 = e.rotate_right(14) ^ e.rotate_right(18) ^ e.rotate_right(41);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(28) ^ a.rotate_right(34) ^ a.rotate_right(39);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        for (dst, add) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *dst = dst.wrapping_add(add);
        }
    }
    let mut out = [0u8; 64];
    for (i, word) in h.iter().enumerate() {
        out[i * 4 * 2..i * 4 * 2 + 8].copy_from_slice(&word.to_be_bytes());
    }
    out
}

// ============================================================================
// 3. RFC 7693 BLAKE2b-512 (Minisign "ED" Prehash)
// ============================================================================
pub fn blake2b_512(data: &[u8]) -> [u8; 64] {
    const IV: [u64; 8] = [
        0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
        0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
    ];
    const SIGMA: [[usize; 16]; 12] = [
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
        [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
        [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
        [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
        [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
        [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
        [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
        [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
        [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    ];

    let mut h = IV;
    h[0] ^= 0x0101_0000 ^ 64; // fanout=1, depth=1, digest_len=64

    let compress = |h: &mut [u64; 8], block: &[u8; 128], t: u128, last: bool| {
        let mut m = [0u64; 16];
        for i in 0..16 {
            let mut b = [0u8; 8];
            b.copy_from_slice(&block[i * 8..i * 8 + 8]);
            m[i] = u64::from_le_bytes(b);
        }
        let mut v = [0u64; 16];
        v[..8].copy_from_slice(h);
        v[8..16].copy_from_slice(&IV);
        v[12] ^= t as u64;
        v[13] ^= (t >> 64) as u64;
        if last {
            v[14] = !v[14];
        }
        let mix = |v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64| {
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
            v[d] = (v[d] ^ v[a]).rotate_right(32);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(24);
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
            v[d] = (v[d] ^ v[a]).rotate_right(16);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(63);
        };
        for s in &SIGMA {
            mix(&mut v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
            mix(&mut v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
            mix(&mut v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
            mix(&mut v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
            mix(&mut v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
            mix(&mut v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
            mix(&mut v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
            mix(&mut v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
        }
        for i in 0..8 {
            h[i] ^= v[i] ^ v[i + 8];
        }
    };

    if data.is_empty() {
        compress(&mut h, &[0u8; 128], 0, true);
    } else {
        let mut offset = 0usize;
        while data.len() - offset > 128 {
            let mut blk = [0u8; 128];
            blk.copy_from_slice(&data[offset..offset + 128]);
            offset += 128;
            compress(&mut h, &blk, offset as u128, false);
        }
        let mut last_blk = [0u8; 128];
        let rem = data.len() - offset;
        last_blk[..rem].copy_from_slice(&data[offset..]);
        compress(&mut h, &last_blk, data.len() as u128, true);
    }

    let mut out = [0u8; 64];
    for (i, word) in h.iter().enumerate() {
        out[i * 8..i * 8 + 8].copy_from_slice(&word.to_le_bytes());
    }
    out
}

// ============================================================================
// 4. RFC 8032 Ed25519 Strict Canonical Verifier
// ============================================================================
type Fe = [i64; 16];
type ExtPoint = [Fe; 4]; // (X, Y, Z, T) on -x^2 + y^2 = 1 + d*x^2*y^2

const FE_0: Fe = [0; 16];
const FE_1: Fe = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const FE_D: Fe = [
    0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070, 0xe898, 0x7779, 0x4079,
    0x8cc7, 0xfe73, 0x2b6f, 0x6cee, 0x5203,
];
const FE_D2: Fe = [
    0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0, 0xd130, 0xeef3, 0x80f2,
    0x198e, 0xfce7, 0x56df, 0xd9dc, 0x2406,
];
const FE_BX: Fe = [
    0xd51a, 0x8f25, 0x2d60, 0xc956, 0xa7b2, 0x9525, 0xc760, 0x692c, 0xdc5c, 0xfdd6, 0xe231,
    0xc0a4, 0x53fe, 0xcd6e, 0x36d3, 0x2169,
];
const FE_BY: Fe = [
    0x6658, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
    0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
];
const FE_I: Fe = [
    0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43, 0xd7a7, 0x3dfb, 0x0099,
    0x2b4d, 0xdf0b, 0x4fc1, 0x2480, 0x2b83,
];

// Group order L = 2^252 + 27742317777372353535851937790883648493 (little-endian)
const ED25519_L: [u8; 32] = [
    0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde,
    0x14, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x10,
];

fn is_canonical_scalar(s: &[u8; 32]) -> bool {
    for i in (0..32).rev() {
        if s[i] < ED25519_L[i] {
            return true;
        }
        if s[i] > ED25519_L[i] {
            return false;
        }
    }
    false
}

fn reduce_mod_l(hash: &[u8; 64]) -> [u8; 32] {
    let mut acc = [0i32; 33];
    for bit_idx in (0..512).rev() {
        let bit = ((hash[bit_idx >> 3] >> (bit_idx & 7)) & 1) as i32;
        let mut carry = bit;
        for limb in acc.iter_mut() {
            let v = (*limb << 1) + carry;
            *limb = v & 0xff;
            carry = v >> 8;
        }
        // Conditional subtract L if acc >= L
        let mut diff = [0i32; 33];
        let mut borrow = 0i32;
        for j in 0..32 {
            let d = acc[j] - (ED25519_L[j] as i32) - borrow;
            if d < 0 {
                diff[j] = d + 256;
                borrow = 1;
            } else {
                diff[j] = d;
                borrow = 0;
            }
        }
        let d_top = acc[32] - borrow;
        if d_top >= 0 {
            diff[32] = d_top;
            acc = diff;
        }
    }
    let mut out = [0u8; 32];
    for j in 0..32 {
        out[j] = acc[j] as u8;
    }
    out
}

fn fe_carry(o: &mut Fe) {
    for _ in 0..2 {
        for i in 0..16 {
            o[i] += 1 << 16;
            let c = o[i] >> 16;
            if i < 15 {
                o[i + 1] += c - 1;
            } else {
                o[0] += 38 * (c - 1);
            }
            o[i] -= c << 16;
        }
    }
}

fn fe_add(a: &Fe, b: &Fe) -> Fe {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = a[i] + b[i];
    }
    o
}

fn fe_sub(a: &Fe, b: &Fe) -> Fe {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = a[i] - b[i];
    }
    o
}

fn fe_mul(a: &Fe, b: &Fe) -> Fe {
    let mut t = [0i64; 31];
    for i in 0..16 {
        for j in 0..16 {
            t[i + j] += a[i] * b[j];
        }
    }
    for i in 0..15 {
        t[i] += 38 * t[i + 16];
    }
    let mut o = [0i64; 16];
    o.copy_from_slice(&t[..16]);
    fe_carry(&mut o);
    o
}

fn fe_sq(a: &Fe) -> Fe {
    fe_mul(a, a)
}

fn fe_inv(i: &Fe) -> Fe {
    let mut c = *i;
    for a in (0..=253).rev() {
        c = fe_sq(&c);
        if a != 2 && a != 4 {
            c = fe_mul(&c, i);
        }
    }
    c
}

fn fe_pow2523(i: &Fe) -> Fe {
    let mut c = *i;
    for a in (0..=250).rev() {
        c = fe_sq(&c);
        if a != 1 {
            c = fe_mul(&c, i);
        }
    }
    c
}

fn fe_unpack(n: &[u8; 32]) -> Fe {
    let mut o = [0i64; 16];
    for i in 0..16 {
        o[i] = (n[2 * i] as i64) + ((n[2 * i + 1] as i64) << 8);
    }
    o[15] &= 0x7fff;
    o
}

fn fe_pack(n: &Fe) -> [u8; 32] {
    let mut t = *n;
    fe_carry(&mut t);
    fe_carry(&mut t);
    let mut m = [0i64; 16];
    for _ in 0..2 {
        m[0] = t[0] - 0xffed;
        for i in 1..15 {
            m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
            m[i - 1] &= 0xffff;
        }
        m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
        let b = (m[15] >> 16) & 1;
        m[14] &= 0xffff;
        m[15] &= 0xffff;
        for i in 0..16 {
            if b == 0 {
                t[i] = m[i];
            }
        }
    }
    let mut out = [0u8; 32];
    for i in 0..16 {
        out[2 * i] = (t[i] & 0xff) as u8;
        out[2 * i + 1] = (t[i] >> 8) as u8;
    }
    out
}

fn pt_add(p: &ExtPoint, q: &ExtPoint) -> ExtPoint {
    let a = fe_mul(&fe_sub(&p[1], &p[0]), &fe_sub(&q[1], &q[0]));
    let b = fe_mul(&fe_add(&p[1], &p[0]), &fe_add(&q[1], &q[0]));
    let c = fe_mul(&fe_mul(&p[3], &q[3]), &FE_D2);
    let d = fe_mul(&p[2], &fe_add(&q[2], &q[2]));
    let e = fe_sub(&b, &a);
    let f = fe_sub(&d, &c);
    let g = fe_add(&d, &c);
    let h = fe_add(&b, &a);
    [fe_mul(&e, &f), fe_mul(&h, &g), fe_mul(&g, &f), fe_mul(&e, &h)]
}

fn pt_scalar_mult(p: &ExtPoint, s: &[u8; 32]) -> ExtPoint {
    let mut q: ExtPoint = [FE_0, FE_1, FE_1, FE_0];
    let mut acc = *p;
    for i in 0..256 {
        let bit = (s[i >> 3] >> (i & 7)) & 1;
        if bit == 1 {
            q = pt_add(&q, &acc);
        }
        acc = pt_add(&acc, &acc);
    }
    q
}

fn pt_pack(p: &ExtPoint) -> [u8; 32] {
    let zi = fe_inv(&p[2]);
    let tx = fe_pack(&fe_mul(&p[0], &zi));
    let mut ty = fe_pack(&fe_mul(&p[1], &zi));
    ty[31] ^= (tx[0] & 1) << 7;
    ty
}

fn pt_unpack_neg(s: &[u8; 32]) -> Result<ExtPoint, VerifyError> {
    let y = fe_unpack(s);
    let y2 = fe_sq(&y);
    let num = fe_sub(&y2, &FE_1);
    let den = fe_add(&fe_mul(&FE_D, &y2), &FE_1);

    let den2 = fe_sq(&den);
    let den4 = fe_sq(&den2);
    let den3 = fe_mul(&den2, &den);
    let v = fe_mul(&num, &fe_mul(&den4, &den3)); // num * den^7
    let mut x = fe_mul(&fe_mul(&num, &den3), &fe_pow2523(&v));

    let chk = fe_mul(&den, &fe_sq(&x));
    if fe_pack(&chk) != fe_pack(&num) {
        x = fe_mul(&x, &FE_I);
        let chk2 = fe_mul(&den, &fe_sq(&x));
        if fe_pack(&chk2) != fe_pack(&num) {
            return Err(VerifyError::InvalidCurvePoint);
        }
    }

    let sign_bit = (s[31] >> 7) & 1;
    let x_bytes = fe_pack(&x);
    if sign_bit == 1 && x_bytes == [0u8; 32] {
        return Err(VerifyError::InvalidCurvePoint);
    }
    if (x_bytes[0] & 1) == sign_bit {
        // We want -A, so negate X when sign matches (keeping opposite sign for -X)
        x = fe_sub(&FE_0, &x);
    }
    let t = fe_mul(&x, &y);
    Ok([x, y, FE_1, t])
}

pub fn verify_ed25519(
    public_key: &[u8; 32],
    message: &[u8],
    signature: &[u8; 64],
) -> Result<(), VerifyError> {
    let mut r_bytes = [0u8; 32];
    let mut s_bytes = [0u8; 32];
    r_bytes.copy_from_slice(&signature[..32]);
    s_bytes.copy_from_slice(&signature[32..64]);

    if !is_canonical_scalar(&s_bytes) {
        return Err(VerifyError::NonCanonicalScalar);
    }

    let neg_a = pt_unpack_neg(public_key)?;
    let k_hash = sha512_chunks(&[&r_bytes, public_key, message]);
    let k_scalar = reduce_mod_l(&k_hash);

    let base_pt: ExtPoint = [FE_BX, FE_BY, FE_1, fe_mul(&FE_BX, &FE_BY)];
    let sb = pt_scalar_mult(&base_pt, &s_bytes);
    let neg_ka = pt_scalar_mult(&neg_a, &k_scalar);
    let r_calc = pt_add(&sb, &neg_ka);

    if pt_pack(&r_calc) == r_bytes {
        Ok(())
    } else {
        Err(VerifyError::SignatureMismatch)
    }
}

// ============================================================================
// 5. Tauri v2 / Minisign Public Key & Signature Parser + Verifier
// ============================================================================
pub fn parse_minisign_pubkey(pubkey_input: &str) -> Result<MinisignPublicKey, VerifyError> {
    let trimmed = pubkey_input.trim();
    if trimmed.is_empty() {
        return Err(VerifyError::InvalidPublicKeyFormat);
    }

    let extract_from_lines = |text: &str| -> Option<Vec<u8>> {
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        let b64_line = if lines.len() >= 2 && lines[0].starts_with("untrusted comment:") {
            lines[1]
        } else if lines.len() == 1 {
            lines[0]
        } else {
            return None;
        };
        base64_decode(b64_line).ok()
    };

    // Tauri config `pubkey` may be Base64(two-line minisign text) OR direct two-line text OR Base64(42 bytes)
    let raw_bytes = if trimmed.starts_with("untrusted comment:") {
        extract_from_lines(trimmed).ok_or(VerifyError::InvalidPublicKeyFormat)?
    } else {
        let first_decoded = base64_decode(trimmed)?;
        if first_decoded.len() == 42 {
            first_decoded
        } else if let Ok(as_utf8) = std::str::from_utf8(&first_decoded) {
            extract_from_lines(as_utf8).ok_or(VerifyError::InvalidPublicKeyFormat)?
        } else {
            return Err(VerifyError::InvalidPublicKeyFormat);
        }
    };

    if raw_bytes.len() != 42 {
        return Err(VerifyError::InvalidPublicKeyFormat);
    }
    if &raw_bytes[0..2] != b"Ed" {
        return Err(VerifyError::UnsupportedAlgorithm);
    }

    let mut key_id = [0u8; 8];
    let mut public_key = [0u8; 32];
    key_id.copy_from_slice(&raw_bytes[2..10]);
    public_key.copy_from_slice(&raw_bytes[10..42]);
    Ok(MinisignPublicKey { key_id, public_key })
}

pub fn verify_tauri_minisign(
    pubkey_input: &str,
    signature_input: &str,
    payload: &[u8],
) -> Result<(), VerifyError> {
    let pubkey = parse_minisign_pubkey(pubkey_input)?;
    let trimmed_sig = signature_input.trim();
    if trimmed_sig.is_empty() {
        return Err(VerifyError::InvalidSignatureFormat);
    }

    // Tauri latest.json `signature` is Base64 of the 4-line `.sig` file (or raw 4-line `.sig` text)
    let sig_text = if trimmed_sig.starts_with("untrusted comment:") {
        trimmed_sig.to_string()
    } else {
        let decoded = base64_decode(trimmed_sig)?;
        if decoded.len() == 74 {
            // Raw 74-byte single-line signature
            return verify_74_byte_sig_block(&pubkey, &decoded, payload, None);
        }
        String::from_utf8(decoded).map_err(|_| VerifyError::InvalidSignatureFormat)?
    };

    let lines: Vec<&str> = sig_text.lines().map(|l| l.trim_end_matches('\r')).collect();
    if lines.len() < 2 || !lines[0].starts_with("untrusted comment:") {
        return Err(VerifyError::InvalidSignatureFormat);
    }

    let sig_block = base64_decode(lines[1].trim())?;
    if sig_block.len() != 74 {
        return Err(VerifyError::InvalidSignatureFormat);
    }

    let trusted_pair = if lines.len() >= 4 {
        let tc_line = lines[2];
        let tc_body = tc_line
            .strip_prefix("trusted comment: ")
            .or_else(|| tc_line.strip_prefix("trusted comment:"))
            .ok_or(VerifyError::InvalidSignatureFormat)?;
        let global_sig_vec = base64_decode(lines[3].trim())?;
        if global_sig_vec.len() != 64 {
            return Err(VerifyError::InvalidSignatureFormat);
        }
        let mut global_sig = [0u8; 64];
        global_sig.copy_from_slice(&global_sig_vec);
        Some((tc_body.as_bytes(), global_sig))
    } else {
        None
    };

    verify_74_byte_sig_block(&pubkey, &sig_block, payload, trusted_pair)
}

fn verify_74_byte_sig_block(
    pubkey: &MinisignPublicKey,
    sig_block: &[u8],
    payload: &[u8],
    trusted_comment: Option<(&[u8], [u8; 64])>,
) -> Result<(), VerifyError> {
    let alg = &sig_block[0..2];
    let sig_key_id = &sig_block[2..10];
    if sig_key_id != pubkey.key_id {
        return Err(VerifyError::KeyIdMismatch);
    }

    let mut ed_sig = [0u8; 64];
    ed_sig.copy_from_slice(&sig_block[10..74]);

    match alg {
        b"ED" => {
            let digest = blake2b_512(payload);
            verify_ed25519(&pubkey.public_key, &digest, &ed_sig)?;
        }
        b"Ed" => {
            verify_ed25519(&pubkey.public_key, payload, &ed_sig)?;
        }
        _ => return Err(VerifyError::UnsupportedAlgorithm),
    }

    if let Some((tc_bytes, global_sig)) = trusted_comment {
        let mut global_msg = Vec::with_capacity(64 + tc_bytes.len());
        global_msg.extend_from_slice(&ed_sig);
        global_msg.extend_from_slice(tc_bytes);
        verify_ed25519(&pubkey.public_key, &global_msg, &global_sig)
            .map_err(|_| VerifyError::TrustedCommentSignatureMismatch)?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_to_bytes(hex: &str) -> Vec<u8> {
        let clean: Vec<u8> = hex.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
        clean
            .chunks_exact(2)
            .map(|pair| {
                let hi = (pair[0] as char).to_digit(16).unwrap();
                let lo = (pair[1] as char).to_digit(16).unwrap();
                ((hi << 4) | lo) as u8
            })
            .collect()
    }

    #[test]
    fn rfc8032_ed25519_test_vectors_and_tamper_rejection_pass() {
        // RFC 8032 Section 7.1 TEST 1 (empty message)
        let pk1: [u8; 32] = hex_to_bytes(
            "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        )
        .try_into()
        .unwrap();
        let sig1: [u8; 64] = hex_to_bytes(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155\
             5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
        )
        .try_into()
        .unwrap();
        assert_eq!(verify_ed25519(&pk1, b"", &sig1), Ok(()));
        assert_eq!(
            verify_ed25519(&pk1, b"x", &sig1),
            Err(VerifyError::SignatureMismatch)
        );

        // RFC 8032 Section 7.1 TEST 2 (1-byte message 0x72)
        let pk2: [u8; 32] = hex_to_bytes(
            "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
        )
        .try_into()
        .unwrap();
        let sig2: [u8; 64] = hex_to_bytes(
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da\
             085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
        )
        .try_into()
        .unwrap();
        assert_eq!(verify_ed25519(&pk2, &[0x72], &sig2), Ok(()));

        // Flip 1 bit in signature -> immediate rejection
        let mut bad_sig = sig2;
        bad_sig[10] ^= 0x01;
        assert!(verify_ed25519(&pk2, &[0x72], &bad_sig).is_err());

        // Non-canonical S = 0xFF..FF >= L -> rejected immediately
        let mut malleable_sig = sig2;
        malleable_sig[32..64].fill(0xFF);
        assert_eq!(
            verify_ed25519(&pk2, &[0x72], &malleable_sig),
            Err(VerifyError::NonCanonicalScalar)
        );
    }

    #[test]
    fn blake2b_512_matches_rfc7693_empty_and_abc_vectors() {
        let empty = blake2b_512(b"");
        assert_eq!(
            &empty[..8],
            &hex_to_bytes("786a02f742015903")[..]
        );
        let abc = blake2b_512(b"abc");
        assert_eq!(
            &abc[..16],
            &hex_to_bytes("ba80a53f981c4d0d6a2797b69f12f6e9")[..]
        );
    }
}
