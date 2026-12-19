use crate::types::{Error, RAY};

/// Computes `floor(a * b / d)` safely for non-negative `i128` values.
///
/// Uses checked `u128` multiplication with a full 256-bit fallback when `a * b`
/// would exceed `u128::MAX`, guaranteeing zero intermediate overflow across the
/// entire `i128` range.
pub fn mul_div_floor(a: i128, b: i128, d: i128) -> Result<i128, Error> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(Error::MathOverflow);
    }
    if a == 0 || b == 0 {
        return Ok(0);
    }
    let ua = a as u128;
    let ub = b as u128;
    let ud = d as u128;

    let res = if let Some(prod) = ua.checked_mul(ub) {
        prod / ud
    } else {
        let (q, _r) = mul_div_256(ua, ub, ud)?;
        q
    };

    i128::try_from(res).map_err(|_| Error::MathOverflow)
}

/// Computes `ceil(a * b / d)` safely for non-negative `i128` values.
pub fn mul_div_ceil(a: i128, b: i128, d: i128) -> Result<i128, Error> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(Error::MathOverflow);
    }
    if a == 0 || b == 0 {
        return Ok(0);
    }
    let ua = a as u128;
    let ub = b as u128;
    let ud = d as u128;

    let res = if let Some(prod) = ua.checked_mul(ub) {
        let q = prod / ud;
        let r = prod % ud;
        if r > 0 {
            q.checked_add(1).ok_or(Error::MathOverflow)?
        } else {
            q
        }
    } else {
        let (q, r) = mul_div_256(ua, ub, ud)?;
        if r > 0 {
            q.checked_add(1).ok_or(Error::MathOverflow)?
        } else {
            q
        }
    };

    i128::try_from(res).map_err(|_| Error::MathOverflow)
}

/// Full 128x128 -> 256-bit product divided by a 128-bit divisor, returning `(quotient, remainder)`.
fn mul_div_256(a: u128, b: u128, d: u128) -> Result<(u128, u128), Error> {
    // Split into 64-bit limbs: a = a_hi * 2^64 + a_lo, b = b_hi * 2^64 + b_lo
    let a_lo = a & 0xFFFF_FFFF_FFFF_FFFF;
    let a_hi = a >> 64;
    let b_lo = b & 0xFFFF_FFFF_FFFF_FFFF;
    let b_hi = b >> 64;

    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;

    let carry_mid = (p0 >> 64) + (p1 & 0xFFFF_FFFF_FFFF_FFFF) + (p2 & 0xFFFF_FFFF_FFFF_FFFF);
    let lo = (p0 & 0xFFFF_FFFF_FFFF_FFFF) | (carry_mid << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (carry_mid >> 64);

    // If hi >= d, quotient would overflow u128
    if hi >= d {
        return Err(Error::MathOverflow);
    }

    // Binary long division of (hi:lo) by d across 128 bits
    let mut rem = hi;
    let mut quot: u128 = 0;

    for i in (0..128).rev() {
        let bit = (lo >> i) & 1;
        // Shift rem left by 1 and bring in next bit; track overflow bit
        let rem_overflow = rem >> 127;
        rem = (rem << 1) | bit;
        if rem_overflow != 0 || rem >= d {
            rem = rem.wrapping_sub(d);
            quot |= 1u128 << i;
        }
    }

    Ok((quot, rem))
}

/// Converts deposited `amount` into vault shares (rounding DOWN to protect existing depositors).
pub fn assets_to_shares_floor(
    amount: i128,
    total_shares: i128,
    total_managed_assets: i128,
) -> Result<i128, Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    if total_shares == 0 || total_managed_assets == 0 {
        return Ok(amount);
    }
    mul_div_floor(amount, total_shares, total_managed_assets)
}

/// Converts vault `shares` into redeemable asset value (rounding DOWN).
pub fn shares_to_assets_floor(
    shares: i128,
    total_shares: i128,
    total_managed_assets: i128,
) -> Result<i128, Error> {
    if shares <= 0 || total_shares == 0 || total_managed_assets == 0 {
        return Ok(0);
    }
    mul_div_floor(shares, total_managed_assets, total_shares)
}

/// Computes shares required to redeem `amount` of assets (rounding UP to prevent drain).
pub fn assets_to_shares_ceil(
    amount: i128,
    total_shares: i128,
    total_managed_assets: i128,
) -> Result<i128, Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    if total_shares == 0 || total_managed_assets == 0 {
        return Err(Error::InsufficientBalance);
    }
    mul_div_ceil(amount, total_shares, total_managed_assets)
}

/// Returns the current share price scaled by `RAY` (1e18).
/// Defaults to `1 * RAY` when the vault has no active shares.
pub fn compute_share_price_ray(
    total_shares: i128,
    total_managed_assets: i128,
) -> Result<i128, Error> {
    if total_shares == 0 || total_managed_assets == 0 {
        return Ok(RAY);
    }
    mul_div_floor(total_managed_assets, RAY, total_shares)
}
