
import { MaterialItem, PricingRule } from '../types';

// 高速化のためのキャッシュと共有インスタンス（毎回のIntl生成・正規表現分割によるメインスレッド停止を防止）
const normalizationCache = new Map<string, string>();
const strictNormalizationCache = new Map<string, string>();
const naturalChunksCache = new Map<string, (string | number)[]>();
const sharedCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const sharedJSTFormatter = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});
const sharedJSTDateTimeFormatter = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

/**
 * 日本時間(JST = UTC+9)の「YYYY-MM-DD」形式の日付文字列を取得します。
 * toISOString().slice(0, 10) が深夜〜朝9時前(JST)に前日(UTC)になるバグを解消します。
 */
export const getTodayJSTString = (d: Date = new Date()): string => {
    const parts = sharedJSTFormatter.formatToParts(d);
    const year = parts.find(p => p.type === 'year')?.value || '2026';
    const month = parts.find(p => p.type === 'month')?.value || '01';
    const day = parts.find(p => p.type === 'day')?.value || '01';
    return `${year}-${month}-${day}`;
};

export const getTodayJSTMonthString = (d: Date = new Date()): string => {
    return getTodayJSTString(d).slice(0, 7);
};

/**
 * 口座番号などの全角数字・全角ハイフン・空白を半角に正規化します（No.106）。
 */
export const toHalfWidthAccountNumber = (val?: string): string => {
    if (!val) return '';
    return val
        .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
        .replace(/[ー－―‐]/g, '-')
        .replace(/[\s　]+/g, '')
        .trim();
};

/**
 * 日本時間(JST)基準で指定日数後(または前)の「YYYY-MM-DD」文字列を返します。
 */
export const addDaysJSTString = (days: number, d: Date = new Date()): string => {
    return getTodayJSTString(new Date(d.getTime() + days * 24 * 60 * 60 * 1000));
};

/**
 * 日本時間(JST)の年月日時分秒パーツを返します（伝票番号採番などブラウザのタイムゾーンに依存させない用途）。
 */
export const getJSTDateTimeParts = (d: Date = new Date()) => {
    const parts = sharedJSTDateTimeFormatter.formatToParts(d);
    const pick = (t: string, fb: string) => parts.find(p => p.type === t)?.value || fb;
    const rawHour = pick('hour', '00');
    return {
        year: pick('year', '2026'),
        month: pick('month', '01'),
        day: pick('day', '01'),
        hour: rawHour === '24' ? '00' : rawHour,
        minute: pick('minute', '00'),
        second: pick('second', '00')
    };
};

/**
 * 対象月(YYYY-MM)と締め日(1-31 または 99=末日)から、重複・抜けのない締め期間 { start, end, invoiceDate } を返します。
 * No.50: 締め日28〜31日の顧客で前月が短い場合でも、前月締日の翌日（＝当月1日）から開始し二重計上を防止します。
 */
export const getBillingPeriod = (targetMonth: string, rawClosingDay?: number): { start: string; end: string; invoiceDate: string } => {
    const [y, m] = targetMonth.split('-').map(Number);
    const closingDay = rawClosingDay || 99;
    const lastDayOfMonth = new Date(y, m, 0).getDate();
    const mm = String(m).padStart(2, '0');

    if (closingDay === 99 || closingDay >= 31) {
        const end = `${y}-${mm}-${String(lastDayOfMonth).padStart(2, '0')}`;
        return {
            start: `${y}-${mm}-01`,
            end,
            invoiceDate: end
        };
    }

    const endDay = Math.min(closingDay, lastDayOfMonth);
    const end = `${y}-${mm}-${String(endDay).padStart(2, '0')}`;

    const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
    const pLastDay = new Date(py, pm, 0).getDate();
    const prevEndDay = Math.min(closingDay, pLastDay);

    let start: string;
    if (prevEndDay >= pLastDay) {
        // 前月締め日が前月末日と一致する場合、翌日は当月1日（前月末日に丸めない）
        start = `${y}-${mm}-01`;
    } else {
        start = `${py}-${String(pm).padStart(2, '0')}-${String(prevEndDay + 1).padStart(2, '0')}`;
    }

    return { start, end, invoiceDate: end };
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * YYYY-MM-DD 形式の日付文字列に日数を加算・減算して YYYY-MM-DD を返します（UTC 基準でタイムゾーン誤差を防止）。
 */
export const shiftIsoDate = (isoDate: string, deltaDays: number): string => {
    if (!ISO_DATE_RE.test(isoDate)) return isoDate;
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
};

/**
 * 請求書表紙（cover）が対象とする集計期間 { start, end } を返します（No.124）。
 * - 新形式: periodStart / periodEnd を優先
 * - 旧形式（欄の無い既存の表紙）: orderDate / date を期間として読む
 */
export const getCoverPeriod = (
    cover?: { periodStart?: string; periodEnd?: string; orderDate?: string; date?: string } | null
): { start: string; end: string } | null => {
    if (!cover) return null;
    const start = cover.periodStart || cover.orderDate || '';
    const end = cover.periodEnd || cover.date || '';
    if (!ISO_DATE_RE.test(start) || !ISO_DATE_RE.test(end)) return null;
    if (start > end) return null;
    return { start, end };
};

/**
 * 指定した終了日(YYYY-MM-DD)が、その取引先の通常の締め日と一致するか判定します（No.124）。
 */
export const isRegularClosingDate = (endDate: string, rawClosingDay?: number): boolean => {
    if (!ISO_DATE_RE.test(endDate)) return false;
    const targetMonth = endDate.slice(0, 7);
    const regular = getBillingPeriod(targetMonth, rawClosingDay);
    return endDate === regular.end;
};

/**
 * 終了日と締め日から請求書の期間トークン（通常締め=YYYYMM、臨時締め=YYYYMMDD）を返します（No.124）。
 */
export const getInvoicePeriodToken = (endDate: string, rawClosingDay?: number): string => {
    if (!ISO_DATE_RE.test(endDate)) return endDate.replace(/-/g, '');
    return isRegularClosingDate(endDate, rawClosingDay)
        ? endDate.slice(0, 7).replace('-', '')
        : endDate.replace(/-/g, '');
};

/**
 * 一括請求書／現場別明細の伝票番号とドキュメントIDを統一ルールで生成します（No.124）。
 */
export const buildInvoiceIdentifiers = (params: {
    endDate: string;
    closingDay?: number;
    safeCustKey: string;
    existingGlobalSlipNumber?: string;
    existingGlobalCoverId?: string;
    siteCode?: string;
    safeSiteKey?: string;
    periodTokenOverride?: string;
}): {
    periodToken: string;
    globalSlipNumber: string;
    globalCoverId: string;
    siteSlipNumber?: string;
    siteCoverId?: string;
} => {
    const {
        endDate,
        closingDay,
        safeCustKey,
        existingGlobalSlipNumber,
        existingGlobalCoverId,
        siteCode,
        safeSiteKey,
        periodTokenOverride
    } = params;
    const periodToken = periodTokenOverride || getInvoicePeriodToken(endDate, closingDay);
    const globalSlipNumber = existingGlobalSlipNumber || `INV-${periodToken}`;
    const globalCoverId = existingGlobalCoverId || `cover_${safeCustKey}_${globalSlipNumber}`;
    const siteSlipNumber = siteCode ? `DET-${periodToken}-${siteCode}` : undefined;
    const siteCoverId = safeSiteKey ? `cover_site_${safeCustKey}_${periodToken}_${safeSiteKey}` : undefined;
    return { periodToken, globalSlipNumber, globalCoverId, siteSlipNumber, siteCoverId };
};

export interface BillingCoverLike {
    id?: string;
    slipNumber?: string;
    periodStart?: string;
    periodEnd?: string;
    orderDate?: string;
    date?: string;
    createdAt?: number;
    grandTotal?: number;
    previousBillingAmount?: number;
    paymentReceived?: number;
}

export interface CustomerPeriodTab {
    start: string;
    end: string;
    kind: 'issued' | 'unbilled_remainder' | 'custom' | 'regular';
    cover?: BillingCoverLike;
}

/**
 * 対象月(targetMonth)における顧客の「期間切り替えタブ一覧」を生成します（No.124 続き・田中さんUX改善）。
 * - 対象月に終了する既存一括表紙をすべてタブ化（例: 11/21〜12/15 発行済）
 * - 対象月内の最新表紙が通常締日より前に終わっている場合（例: 20日締めで12/15締め済）、
 *   後半の未発行期間（12/16〜12/31）タブを自動追加して1クリック切替可能にする
 */
export const buildCustomerPeriodTabs = (params: {
    targetMonth: string;
    closingDay?: number;
    customerGlobalCovers: BillingCoverLike[];
    customPeriod?: { start: string; end: string } | null;
}): CustomerPeriodTab[] => {
    const { targetMonth, closingDay, customerGlobalCovers, customPeriod } = params;
    const base = getBillingPeriod(targetMonth, closingDay);
    const monthEnd = getBillingPeriod(targetMonth, 99).end;

    const coversInMonth = customerGlobalCovers
        .map(c => ({ cover: c, period: getCoverPeriod(c) }))
        .filter((x): x is { cover: BillingCoverLike; period: { start: string; end: string } } =>
            Boolean(x.period && x.period.end.startsWith(targetMonth))
        )
        .sort((a, b) => a.period.end.localeCompare(b.period.end));

    const tabs: CustomerPeriodTab[] = coversInMonth.map(x => ({
        start: x.period.start,
        end: x.period.end,
        kind: 'issued',
        cover: x.cover
    }));

    if (coversInMonth.length > 0) {
        const latestInMonthEnd = coversInMonth[coversInMonth.length - 1].period.end;
        // 早期締め（例: 20日締めの取引先が12/15で締めた）で、まだその月の後半が残っている場合は未発行タブを横に並べる
        if (latestInMonthEnd < base.end && latestInMonthEnd < monthEnd) {
            const remStart = shiftIsoDate(latestInMonthEnd, 1);
            tabs.push({
                start: remStart,
                end: monthEnd,
                kind: 'unbilled_remainder'
            });
        }
    } else {
        // 対象月に終了する表紙がまだ無い場合は、通常期間（前回途中締めがあれば翌日〜）を1タブとして表示
        let latestMidEnd: string | null = null;
        for (const c of customerGlobalCovers) {
            const p = getCoverPeriod(c);
            if (!p) continue;
            if (p.end >= base.start && p.end < base.end) {
                if (!latestMidEnd || p.end > latestMidEnd) latestMidEnd = p.end;
            }
        }
        tabs.push({
            start: latestMidEnd ? shiftIsoDate(latestMidEnd, 1) : base.start,
            end: base.end,
            kind: 'regular'
        });
    }

    if (
        customPeriod &&
        ISO_DATE_RE.test(customPeriod.start) &&
        ISO_DATE_RE.test(customPeriod.end) &&
        customPeriod.start <= customPeriod.end
    ) {
        const alreadyListed = tabs.some(t => t.start === customPeriod.start && t.end === customPeriod.end);
        if (!alreadyListed) {
            tabs.push({
                start: customPeriod.start,
                end: customPeriod.end,
                kind: 'custom'
            });
        }
    }

    return tabs;
};

/**
 * 対象月・締め日・既存の全現場一括表紙・任意期間指定から、実際に集計・発行に使う期間を解決します（No.124）。
 * 優先順位:
 *  1. 明示的な再作成対象表紙(reissueCover) → その表紙の期間
 *  2. ユーザーが画面で指定・選択した期間(customPeriod) → その期間（両端一致の既存表紙があれば再作成対象）
 *  3. 対象月に終了する表紙がある場合:
 *     - 早期締め（最新表紙の終了日 < 通常締日 かつ < 月末）なら、後半の未発行期間（翌日〜月末）を既定表示（例: 12/15締済→12/16〜12/31をすぐ確認可）
 *     - それ以外は対象月内の最新表紙（通常月なら INV-YYYYMM と同一）
 *  4. 通常の締め期間(getBillingPeriod)。ただし通常期間の途中に終わる既存表紙がある場合はその翌日から開始（1月分→1/1〜1/20）
 */
export const resolveCustomerBillingPeriod = (params: {
    targetMonth: string;
    closingDay?: number;
    customerGlobalCovers: BillingCoverLike[];
    customPeriod?: { start: string; end: string } | null;
    reissueCover?: BillingCoverLike | null;
}): {
    start: string;
    end: string;
    invoiceDate: string;
    isCustomSelected: boolean;
    isUnbilledRemainderDefault?: boolean;
    adjustedFromPrevCover?: BillingCoverLike;
    matchedExistingCover?: BillingCoverLike;
} => {
    const { targetMonth, closingDay, customerGlobalCovers, customPeriod, reissueCover } = params;

    if (reissueCover) {
        const p = getCoverPeriod(reissueCover);
        if (p) {
            return {
                start: p.start,
                end: p.end,
                invoiceDate: p.end,
                isCustomSelected: false,
                matchedExistingCover: reissueCover
            };
        }
    }

    if (customPeriod && ISO_DATE_RE.test(customPeriod.start) && ISO_DATE_RE.test(customPeriod.end) && customPeriod.start <= customPeriod.end) {
        // 開始日と終了日の両方が一致する既存表紙だけを再作成対象とする（終了日だけ同じ場合は重複チェックで止める・QA id=252 1つ目）
        const matched = customerGlobalCovers.find(c => {
            const p = getCoverPeriod(c);
            return Boolean(p && p.start === customPeriod.start && p.end === customPeriod.end);
        });
        return {
            start: customPeriod.start,
            end: customPeriod.end,
            invoiceDate: customPeriod.end,
            isCustomSelected: !matched,
            matchedExistingCover: matched
        };
    }

    const base = getBillingPeriod(targetMonth, closingDay);
    const monthEnd = getBillingPeriod(targetMonth, 99).end;

    const coversInMonth = customerGlobalCovers
        .map(c => ({ cover: c, period: getCoverPeriod(c) }))
        .filter((x): x is { cover: BillingCoverLike; period: { start: string; end: string } } =>
            Boolean(x.period && x.period.end.startsWith(targetMonth))
        )
        .sort((a, b) => a.period.end.localeCompare(b.period.end));

    if (coversInMonth.length > 0) {
        const latestInMonth = coversInMonth[coversInMonth.length - 1];
        // 早期締め済み（例: 20日締めで12/15締め済）かつ後半未発行なら、後半期間(12/16〜12/31)を既定で開く
        if (latestInMonth.period.end < base.end && latestInMonth.period.end < monthEnd) {
            return {
                start: shiftIsoDate(latestInMonth.period.end, 1),
                end: monthEnd,
                invoiceDate: monthEnd,
                isCustomSelected: false,
                isUnbilledRemainderDefault: true,
                adjustedFromPrevCover: latestInMonth.cover
            };
        }
        return {
            start: latestInMonth.period.start,
            end: latestInMonth.period.end,
            invoiceDate: latestInMonth.period.end,
            isCustomSelected: false,
            matchedExistingCover: latestInMonth.cover
        };
    }

    // 通常期間の途中（base.start <= cover.end < base.end）で終わる既存表紙があれば、その翌日から開始して二重請求を防ぐ
    let latestMidCover: { cover: BillingCoverLike; end: string } | null = null;
    for (const c of customerGlobalCovers) {
        const p = getCoverPeriod(c);
        if (!p) continue;
        if (p.end >= base.start && p.end < base.end) {
            if (!latestMidCover || p.end > latestMidCover.end) {
                latestMidCover = { cover: c, end: p.end };
            }
        }
    }

    if (latestMidCover) {
        const adjustedStart = shiftIsoDate(latestMidCover.end, 1);
        return {
            start: adjustedStart,
            end: base.end,
            invoiceDate: base.end,
            isCustomSelected: false,
            adjustedFromPrevCover: latestMidCover.cover
        };
    }

    return {
        start: base.start,
        end: base.end,
        invoiceDate: base.end,
        isCustomSelected: false
    };
};

/**
 * 指定期間 [start, end] と1日でも重なる既存の一括請求書表紙をすべて返します（再作成対象の表紙自身は除外）（No.124）。
 */
export const findOverlappingGlobalCovers = <T extends BillingCoverLike>(
    start: string,
    end: string,
    customerGlobalCovers: T[],
    excludeCoverId?: string | null
): { cover: T; period: { start: string; end: string } }[] => {
    const overlaps: { cover: T; period: { start: string; end: string } }[] = [];
    for (const c of customerGlobalCovers) {
        if (excludeCoverId && c.id && c.id === excludeCoverId) continue;
        const p = getCoverPeriod(c);
        if (!p) continue;
        if (start <= p.end && p.start <= end) {
            overlaps.push({ cover: c, period: p });
        }
    }
    overlaps.sort((a, b) => a.period.end.localeCompare(b.period.end));
    return overlaps;
};

/**
 * 前回御請求額の元となる直前の一括表紙を返します（No.124 / QA id=252 2つ目）。
 * - 今回の開始日(start)より前に終わる一括表紙のうち、終了日が最も新しいものを採用する
 * - ただし、その終了日が「今回の終了日(end)の暦の前月1日」より前であれば、間の月が未発行とみなして使わず undefined（0円）を返す
 */
export const findPreviousBillingCover = <T extends BillingCoverLike>(params: {
    start: string;
    end: string;
    customerGlobalCovers: T[];
    excludeCoverId?: string | null;
}): T | undefined => {
    const { start, end, customerGlobalCovers, excludeCoverId } = params;
    if (!ISO_DATE_RE.test(start) || !ISO_DATE_RE.test(end)) return undefined;

    const [ey, em] = end.slice(0, 7).split('-').map(Number);
    const [py, pm] = em === 1 ? [ey - 1, 12] : [ey, em - 1];
    const minAllowedEnd = `${py}-${String(pm).padStart(2, '0')}-01`;

    let best: { cover: T; end: string; createdAt: number } | null = null;
    for (const c of customerGlobalCovers) {
        if (excludeCoverId && c.id && c.id === excludeCoverId) continue;
        const p = getCoverPeriod(c);
        if (!p || p.end >= start) continue;
        const created = c.createdAt || 0;
        if (!best || p.end > best.end || (p.end === best.end && created > best.createdAt)) {
            best = { cover: c, end: p.end, createdAt: created };
        }
    }

    if (!best) return undefined;
    // 今回の開始日のちょうど前日に終わる一括表紙は、2か月分を1枚にまとめる場合でも古さに関係なく使う（QA id=257 4つ目）
    if (best.end === shiftIsoDate(start, -1)) return best.cover;
    if (best.end < minAllowedEnd) return undefined;
    return best.cover;
};

/**
 * 顧客の既存一括表紙のうち、期間終了日が最も新しい1件（取り消し可能な最新請求書）を返します（No.124）。
 */
export const findLatestGlobalCover = <T extends BillingCoverLike>(customerGlobalCovers: T[]): T | undefined => {
    let best: { cover: T; end: string; createdAt: number } | null = null;
    for (const c of customerGlobalCovers) {
        const p = getCoverPeriod(c);
        if (!p) continue;
        const created = c.createdAt || 0;
        if (!best || p.end > best.end || (p.end === best.end && created > best.createdAt)) {
            best = { cover: c, end: p.end, createdAt: created };
        }
    }
    return best?.cover;
};

const extractNaturalChunks = (s: string): (string | number)[] => {
    let cached = naturalChunksCache.get(s);
    if (cached !== undefined) return cached;
    const normalized = s.replace(/[０-９]/g, (m) => String.fromCharCode(m.charCodeAt(0) - 0xfee0))
                        .replace(/[×*xＸ]/g, ' x ');
    const rawChunks = normalized.match(/(\d+|\D+)/g) || [];
    cached = rawChunks.map(chunk => {
        const code = chunk.charCodeAt(0);
        if (code >= 48 && code <= 57) {
            return parseInt(chunk, 10);
        }
        return chunk.toLowerCase();
    });
    if (naturalChunksCache.size > 30000) naturalChunksCache.clear();
    naturalChunksCache.set(s, cached);
    return cached;
};

/**
 * Natural comparison function that handles numbers within strings correctly.
 * Useful for sorting sizes like 15, 20, 25, 100, etc.
 */
export const naturalCompare = (a: string, b: string): number => {
    if (a === b) return 0;
    const chunksA = extractNaturalChunks(a);
    const chunksB = extractNaturalChunks(b);
    const len = Math.max(chunksA.length, chunksB.length);

    for (let i = 0; i < len; i++) {
        const valA = chunksA[i];
        const valB = chunksB[i];

        if (valA === undefined) return -1;
        if (valB === undefined) return 1;

        if (typeof valA === 'number' && typeof valB === 'number') {
            if (valA !== valB) return valA - valB;
        } else if (typeof valA === 'string' && typeof valB === 'string') {
            if (valA !== valB) {
                const cmp = sharedCollator.compare(valA, valB);
                if (cmp !== 0) return cmp;
            }
        } else {
            // Numbers come before strings
            return typeof valA === 'number' ? -1 : 1;
        }
    }

    return 0;
};

/**
 * Normalizes text for search by:
 * 1. Converting Hiragana to Katakana
 * 2. Converting Full-width alphanumeric characters to Half-width
 * 3. Converting Half-width Katakana to Full-width Katakana
 * 4. Converting to lowercase
 * 5. Normalizing dashes and hyphens
 * 6. Trimming whitespace
 */
export const normalizeForSearch = (text: string): string => {
    if (!text) return '';
    if (normalizationCache.has(text)) return normalizationCache.get(text)!;
    
    let normalized = text.trim();

    // 1. Hiragana to Katakana
    normalized = normalized.replace(/[\u3041-\u3096]/g, (match) => {
        const chr = match.charCodeAt(0) + 0x60;
        return String.fromCharCode(chr);
    });

    // 2. Full-width alphanumeric/symbols to Half-width
    normalized = normalized.replace(/[！-～]/g, (match) => {
        return String.fromCharCode(match.charCodeAt(0) - 0xfee0);
    });

    // 3. Half-width Katakana to Full-width Katakana
    const kanaMap: Record<string, string> = {
        'ｱ': 'ア', 'ｲ': 'イ', 'ｳ': 'ウ', 'ｴ': 'エ', 'ｵ': 'オ',
        'ｶ': 'カ', 'ｷ': 'キ', 'ｸ': 'ク', 'ｹ': 'ケ', 'ｺ': 'コ',
        'ｻ': 'サ', 'ｼ': 'シ', 'ｽ': 'ス', 'ｾ': 'セ', 'ｿ': 'ソ',
        'ﾀ': 'タ', 'ﾁ': 'チ', 'ﾂ': 'ツ', 'ﾃ': 'テ', 'ﾄ': 'ト',
        'ﾅ': 'ナ', 'ﾆ': 'ニ', 'ﾇ': 'ヌ', 'ﾈ': 'ネ', 'ﾉ': 'ノ',
        'ﾊ': 'ハ', 'ﾋ': 'ヒ', 'ﾌ': 'フ', 'ﾍ': 'ヘ', 'ﾎ': 'ホ',
        'ﾏ': 'マ', 'ﾐ': 'ミ', 'ﾑ': 'ム', 'ﾒ': 'メ', 'ﾓ': 'モ',
        'ﾔ': 'ヤ', 'ﾕ': 'ユ', 'ﾖ': 'ヨ',
        'ﾗ': 'ラ', 'ﾘ': 'リ', 'ﾙ': 'ル', 'ﾚ': 'レ', 'ﾛ': 'ロ',
        'ﾜ': 'ワ', 'ｦ': 'ヲ', 'ﾝ': 'ン',
        'ｧ': 'ァ', 'ｨ': 'ィ', 'ｩ': 'ゥ', 'ｪ': 'ェ', 'ｫ': 'ォ',
        'ｯ': 'ッ', 'ｬ': 'ャ', 'ｭ': 'ュ', 'ｮ': 'ョ',
        'ﾞ': '゛', 'ﾟ': '゜', 'ｰ': 'ー'
    };
    normalized = normalized.replace(/[ｦ-ﾟ]/g, (match) => kanaMap[match] || match);

    // 4. Combining Dakuten/Handakuten
    normalized = normalized.replace(/カ゛/g, 'ガ').replace(/キ゛/g, 'ギ').replace(/ク゛/g, 'グ').replace(/ケ゛/g, 'ゲ').replace(/コ゛/g, 'ゴ')
                           .replace(/サ゛/g, 'ザ').replace(/シ゛/g, 'ジ').replace(/ス゛/g, 'ズ').replace(/セ゛/g, 'ゼ').replace(/ソ゛/g, 'ゾ')
                           .replace(/タ゛/g, 'ダ').replace(/チ゛/g, 'ヂ').replace(/ツ゛/g, 'ヅ').replace(/テ゛/g, 'デ').replace(/ト゛/g, 'ド')
                           .replace(/ハ゛/g, 'バ').replace(/ヒ゛/g, 'ビ').replace(/フ゛/g, 'ブ').replace(/ヘ゛/g, 'ベ').replace(/ホ゛/g, 'ボ')
                           .replace(/ハ゜/g, 'パ').replace(/ヒ゜/g, 'ピ').replace(/フ゜/g, 'プ').replace(/ヘ゜/g, 'ペ').replace(/ホ゜/g, 'ポ')
                           .replace(/ウ゛/g, 'ヴ');

    // 5. Lowercase
    normalized = normalized.toLowerCase();

    // 6. Unify dimension/multiplication symbols (× ✕ ✖ * ＊ x X -> x)
    normalized = normalized.replace(/[×✕✖✗✘*＊]/g, 'x');

    // 7. Unify hyphens/dashes (including U+2212 minus) to "-" and wave dashes (〜/～) to "~"
    normalized = normalized.replace(/[ーｰ－‐‑‒–—―⁃\-\u2212]/g, '-').replace(/[\u301c\uff5e]/g, '~');

    // 8. Space normalization (full-width to half-width) & collapse spaces around 'x' between digits (including 3 x 9 x 1000)
    normalized = normalized.replace(/　/g, ' ');
    normalized = normalized.replace(/\s+/g, ' ');
    normalized = normalized.replace(/(\d)\s*x\s*(?=\d)/g, '$1x');

    const result = normalized.trim();
    normalizationCache.set(text, result);
    return result;
};

const strictNorm = (s: string): string => {
    if (!s) return '';
    if (strictNormalizationCache.has(s)) return strictNormalizationCache.get(s)!;

    let n = normalizeForSearch(s);
    // Remove corporate suffixes
    n = n.replace(/株式会社|有限会社|合同会社|合資会社|合名会社|（株）|\(株\)|㈱|（有）|\(有\)|㈲|（合）|（名）/g, '');
    // Remove all non-alphanumeric/Japanese characters
    const result = n.replace(/[^a-zA-Z0-9\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/g, '');
    strictNormalizationCache.set(s, result);
    return result;
};

// Cache for customer-specific rules to avoid repeated filtering
let lastPricingRules: PricingRule[] | null = null;
let customerRulesCache = new Map<string, PricingRule[]>();

/**
 * Calculates applied price based on customer and site rules.
 * Optimized for high performance with caching.
 */
export const getAppliedPrice = (item: MaterialItem, activeCustomer: string | null, activeSite: string | null, pricingRules: PricingRule[]): number => {
    const basePrice = item.sellingPrice || 0;
    if (!activeCustomer || !pricingRules || pricingRules.length === 0) return basePrice;

    // Clear only customer rules cache if the source rules array has changed (keep text normalization caches intact)
    if (pricingRules !== lastPricingRules) {
        customerRulesCache.clear();
        lastPricingRules = pricingRules;
    }

    // Pre-filter rules for the current customer (cached)
    let customerRules = customerRulesCache.get(activeCustomer);
    if (!customerRules) {
        const sc = strictNorm(activeCustomer);
        customerRules = pricingRules.filter(r => {
            // 1. customerId による完全ID一致（最優先）
            if (r.customerId && r.customerId === activeCustomer) return true;
            // 2. customerName による厳格完全一致（社名類似による別会社誤用を防ぐ）
            const rSc = strictNorm(r.customerName);
            return rSc === sc;
        });
        customerRulesCache.set(activeCustomer, customerRules);
    }

    if (customerRules.length === 0) return basePrice;

    const findBestRule = (scopeRules: PricingRule[]) => {
        // 1. Exact Material ID Match (資材背番号の一致を最優先)
        let r = scopeRules.find(r => r.materialId && r.materialId === item.id);
        if (r) return r;

        // 2. Name + Category + Model + Dimensions Match
        const normName = normalizeForSearch(item.name);
        const normCat = normalizeForSearch(item.category);
        const normModel = normalizeForSearch(item.model || '');
        const normDims = normalizeForSearch(item.dimensions || '');
        
        r = scopeRules.find(r => 
            !r.materialId &&
            normalizeForSearch(r.materialName || '') === normName &&
            normalizeForSearch(r.category) === normCat &&
            normalizeForSearch(r.model || '') === normModel &&
            normalizeForSearch(r.dimensions || '') === normDims
        );
        if (r) return r;

        // 3. Name + Category + Model Match
        r = scopeRules.find(r => 
            !r.materialId &&
            normalizeForSearch(r.materialName || '') === normName &&
            normalizeForSearch(r.category) === normCat &&
            normalizeForSearch(r.model || '') === normModel
        );
        if (r) return r;

        // 4. Category + Model Match
        if (item.model) {
            r = scopeRules.find(r => 
                !r.materialId &&
                normalizeForSearch(r.category) === normCat && 
                normalizeForSearch(r.model || '') === normModel
            );
            if (r) return r;
        }

        // 5. Category Match (model: 'All')
        r = scopeRules.find(r => 
            !r.materialId &&
            normalizeForSearch(r.category) === normCat && 
            (!r.model || r.model === 'All' || r.model === '')
        );
        return r;
    };

    // Site common check
    const isCommonSite = (siteName: string | undefined | null) => {
        if (!siteName) return true;
        const norm = normalizeForSearch(siteName);
        return norm === '' || norm === 'キョウツウ' || norm === 'ゼンゲンジャウキョウツウ' || norm === 'イッパン';
    };

    // Priority: 1. Site-specific rule, 2. Customer-common rule
    let rule: PricingRule | undefined;
    if (activeSite && activeSite !== '' && !isCommonSite(activeSite)) {
        const normSite = normalizeForSearch(activeSite);
        const siteRules = customerRules.filter(r => !isCommonSite(r.siteName) && normalizeForSearch(r.siteName || '') === normSite);
        rule = findBestRule(siteRules);
    }

    if (!rule) {
        const commonRules = customerRules.filter(r => isCommonSite(r.siteName));
        rule = findBestRule(commonRules);
    }

    if (rule) {
        if (rule.method === 'fixed_price') {
            return rule.value;
        } else if (rule.method === 'percent_of_list' && item.listPrice > 0) {
            return Math.round(item.listPrice * (rule.value / 100));
        } else if (rule.method === 'markup_on_cost' && item.costPrice > 0) {
            return Math.round(item.costPrice * (1 + (rule.value / 100)));
        }
    }

    return basePrice;
};

/**
 * Calculates a match-quality score for a single term against a field value.
 * Higher score = better match.
 *   4: exact full match
 *   3: word-boundary match (term appears as a standalone word/token)
 *   2: starts-with match (field starts with term)
 *   1: substring match
 *   0: no match
 *
 * "Word boundary" here means the character before/after the term is
 * not alphanumeric or Japanese, so "T" won't score 3 against "LT".
 */
const BOUNDARY_RE = /[\s\-_\/×x・,.()\[\]{}]/;
const WORD_CHAR_RE = /[a-z0-9\u3040-\u30ff\u4e00-\u9fff]/;
const MONTH_TERM_RE = /^\d{4}[-/]\d{1,2}$/;

const isBoundaryChar = (c: string) => BOUNDARY_RE.test(c) || !WORD_CHAR_RE.test(c);

interface PrecomputedSearchEntry {
    fields: string[];
    compactFields: string[];
    historyMonth: string;
    compactHistoryMonth: string;
    compactCombined: string;
    compactCombinedWithMonth: string;
    sortKey: string;
}

const precomputedSearchCache = new WeakMap<object, PrecomputedSearchEntry>();

const getPrecomputedSearch = (item: MaterialItem): PrecomputedSearchEntry => {
    const cached = precomputedSearchCache.get(item);
    if (cached) return cached;

    const fName = normalizeForSearch(item.name || '');
    const fCat = normalizeForSearch(item.category || '');
    const fModel = normalizeForSearch(item.model || '');
    const fMfg = normalizeForSearch(item.manufacturer || '');
    const fLoc = normalizeForSearch(item.location || '');
    const fDims = normalizeForSearch(item.dimensions || '');
    const fSize = normalizeForSearch(item.size || '');
    const historyMonth = normalizeForSearch((item as any).historyMonth || '');

    const fields = [fName, fCat, fModel, fMfg, fLoc, fDims, fSize];
    const compactFields = fields.map(f => (f.indexOf(' ') !== -1 ? f.replace(/\s+/g, '') : f));
    const compactHistoryMonth = historyMonth.indexOf(' ') !== -1 ? historyMonth.replace(/\s+/g, '') : historyMonth;
    const compactCombined = compactFields.join('\0');
    const compactCombinedWithMonth = compactHistoryMonth ? `${compactCombined}\0${compactHistoryMonth}` : compactCombined;
    const sortKey = `${fName} ${fModel} ${fDims}`;

    const entry: PrecomputedSearchEntry = {
        fields,
        compactFields,
        historyMonth,
        compactHistoryMonth,
        compactCombined,
        compactCombinedWithMonth,
        sortKey
    };
    precomputedSearchCache.set(item, entry);
    return entry;
};

const termScorePrecomputed = (field: string, compactField: string, term: string, compactTerm: string): number => {
    const idx = field.indexOf(term);
    if (idx === -1) {
        if (compactTerm && compactField.indexOf(compactTerm) !== -1) {
            return compactField === compactTerm ? 4 : 1;
        }
        return 0;
    }
    if (field === term) return 4;

    const before = idx > 0 ? field[idx - 1] : ' ';
    const after = idx + term.length < field.length ? field[idx + term.length] : ' ';
    if (isBoundaryChar(before) && isBoundaryChar(after)) return 3;

    if (idx === 0) return 2;
    return 1;
};

/**
 * Filter and sort items based on multiple search terms.
 * Scoring priority per term: exact(4) > word-boundary(3) > starts-with(2) > substring(1).
 * This prevents "LT" / "RT" from outranking a lone "T" search.
 */
export const filterAndSortItems = (items: MaterialItem[], searchTerms: string): MaterialItem[] => {
    if (!searchTerms.trim()) return items;

    const rawTerms = searchTerms.split(/\s+/).map(t => normalizeForSearch(t)).filter(t => t.length > 0);
    if (rawTerms.length === 0) return items;

    const preparedTerms = rawTerms.map(term => ({
        term,
        compactTerm: term.indexOf(' ') !== -1 ? term.replace(/\s+/g, '') : term,
        isMonth: MONTH_TERM_RE.test(term)
    }));

    const scored: Array<{ item: MaterialItem; score: number; sortKey: string }> = [];
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const entry = getPrecomputedSearch(item);
        let totalScore = 0;
        let matchedAll = true;

        for (let tIdx = 0; tIdx < preparedTerms.length; tIdx++) {
            const { term, compactTerm, isMonth } = preparedTerms[tIdx];
            // 高速プレフィルタ: 空白除去連結文字列に含まれなければ7項目すべて不一致が確定するため即スキップ
            const haystack = isMonth ? entry.compactCombinedWithMonth : entry.compactCombined;
            if (compactTerm && haystack.indexOf(compactTerm) === -1) {
                matchedAll = false;
                break;
            }

            let best = 0;
            const fields = entry.fields;
            const compactFields = entry.compactFields;
            for (let fIdx = 0; fIdx < fields.length; fIdx++) {
                const s = termScorePrecomputed(fields[fIdx], compactFields[fIdx], term, compactTerm);
                if (s > best) {
                    best = s;
                    if (best === 4) break;
                }
            }
            if (best < 4 && isMonth && entry.historyMonth) {
                const s = termScorePrecomputed(entry.historyMonth, entry.compactHistoryMonth, term, compactTerm);
                if (s > best) best = s;
            }
            if (best === 0) {
                matchedAll = false;
                break;
            }
            totalScore += best;
        }

        if (matchedAll) {
            scored.push({ item, score: totalScore, sortKey: entry.sortKey });
        }
    }

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return naturalCompare(a.sortKey, b.sortKey);
    });

    return scored.map(s => s.item);
};
