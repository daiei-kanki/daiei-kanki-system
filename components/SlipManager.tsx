import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { Slip, SlipItem, SlipType, DeliveryTime, DeliveryDestination, MaterialItem, PricingRule, Customer } from '../types';
import { FEATURE_FLAGS, FEATURE_DISABLED_MESSAGES } from '../config/featureFlags';
import { X, Trash2, Printer, FileText, ShoppingCart, Save, HardHat, Loader2, Edit3, FileOutput, CheckSquare, Square, Search, MapPin, Clock, Users, Info, RotateCcw, AlertTriangle, ArrowRight, Package, Layers, Check, PlusCircle, Calculator, History, Archive, FileStack, ChevronDown, ChevronRight, Building2, Eye, EyeOff, Calendar, User, UserCheck, Camera, Sparkles, Plus, Minus, MessageSquare, Edit2, LayoutGrid, FileSearch, Database, Mail, GripVertical } from 'lucide-react';
import * as storage from '../services/firebaseService';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import {
    normalizeForSearch,
    filterAndSortItems,
    getAppliedPrice,
    naturalCompare,
    getTodayJSTString,
    getTodayJSTMonthString,
    getJSTDateTimeParts,
    getBillingPeriod,
    toHalfWidthAccountNumber,
    shiftIsoDate,
    getCoverPeriod,
    isRegularClosingDate,
    getInvoicePeriodToken,
    buildInvoiceIdentifiers,
    resolveCustomerBillingPeriod,
    findOverlappingGlobalCovers,
    findPreviousBillingCover,
    findLatestGlobalCover,
    buildCustomerPeriodTabs
} from '../services/searchUtils';
import { parseReturnMemo } from '../services/geminiService';

import { AppSettings } from '../types';

// No.105: 設定読込失敗時に古い口座番号やメールを誤印字しないよう、予備の会社情報・口座番号はハードコードしない
const EMPTY_COMPANY_INFO: AppSettings = {
    companyName: "",
    postalCode: "",
    address: "",
    phone: "",
    fax: "",
    email: "",
    invoiceNumber: "",
    categories: [],
    banks: []
};

const HISTORY_CUSTOM_PERIODS_STORAGE_KEY = 'corexia_history_custom_periods_v1';

const loadPersistedCustomPeriods = (month: string): Record<string, { start: string; end: string }> => {
    try {
        if (typeof window === 'undefined' || !window.localStorage) return {};
        const raw = window.localStorage.getItem(HISTORY_CUSTOM_PERIODS_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        const byMonth = parsed && typeof parsed === 'object' ? parsed[month] : null;
        if (!byMonth || typeof byMonth !== 'object') return {};
        const cleaned: Record<string, { start: string; end: string }> = {};
        Object.entries(byMonth).forEach(([k, v]: [string, any]) => {
            if (v && typeof v.start === 'string' && typeof v.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.start) && /^\d{4}-\d{2}-\d{2}$/.test(v.end) && v.start <= v.end) {
                cleaned[k] = { start: v.start, end: v.end };
            }
        });
        return cleaned;
    } catch {
        return {};
    }
};

const savePersistedCustomPeriods = (month: string, periods: Record<string, { start: string; end: string }>) => {
    try {
        if (typeof window === 'undefined' || !window.localStorage) return;
        const raw = window.localStorage.getItem(HISTORY_CUSTOM_PERIODS_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const nextAll = (parsed && typeof parsed === 'object') ? { ...parsed } : {};
        if (Object.keys(periods).length > 0) {
            nextAll[month] = periods;
        } else {
            delete nextAll[month];
        }
        window.localStorage.setItem(HISTORY_CUSTOM_PERIODS_STORAGE_KEY, JSON.stringify(nextAll));
    } catch {
        // ignore storage errors
    }
};

const generateId = () => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
};

// 返品の単価・時期選択モーダル
const ReturnResolutionModal = ({ results, onApply, onClose }: { results: any[], onApply: (items: any[]) => void, onClose: () => void }) => {
    const [resolutions, setResolutions] = useState<any[]>(results.map(r => ({
        ...r,
        selectedItem: r.suggestedItems && r.suggestedItems.length === 1 ? r.suggestedItems[0] : null,
        confirmedQuantity: r.quantity
    })));

    const handleSelect = (resultIdx: number, item: any) => {
        const next = [...resolutions];
        next[resultIdx].selectedItem = item;
        setResolutions(next);
    };

    const isValid = resolutions.every(r => r.selectedItem);

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[250] flex items-center justify-center p-4">
            <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
                <div className="p-6 border-b flex justify-between items-center bg-rose-50/50">
                    <div>
                        <h2 className="text-xl font-black text-rose-900 flex items-center gap-2">
                            <Sparkles className="text-rose-500" /> 返品単価・時期の最終確認
                        </h2>
                        <p className="text-[10px] text-rose-600 font-bold mt-1 uppercase tracking-widest">Select relevant delivery records</p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-rose-100 rounded-xl transition-all"><X size={24} /></button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-slate-50/30">
                    {resolutions.map((res, idx) => (
                        <div key={idx} className="bg-white rounded-2xl p-5 border shadow-sm">
                            <div className="flex justify-between items-start mb-4">
                                <div>
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">手書き解析結果:</span>
                                    <div className="text-base font-black text-slate-800">{res.originalText} <span className="text-rose-600 ml-2">数量: {res.quantity}</span></div>
                                </div>
                                {res.selectedItem && <div className="bg-emerald-500 text-white text-[8px] px-2 py-1 rounded-full font-black animate-pulse">MATCHED</div>}
                            </div>

                            {res.suggestedItems && res.suggestedItems.length > 0 ? (
                                <div className="space-y-2">
                                    <p className="text-[10px] font-black text-slate-400 mb-2 uppercase tracking-tighter">納品履歴から一つ選択してください:</p>
                                    <div className="grid grid-cols-1 gap-2">
                                        {res.suggestedItems.map((item: any, i: number) => (
                                            <button
                                                key={i}
                                                onClick={() => handleSelect(idx, item)}
                                                className={`w-full text-left p-4 rounded-xl border-2 transition-all ${res.selectedItem?.id === item.id ? 'border-emerald-500 bg-emerald-50 shadow-inner' : 'border-slate-100 hover:border-rose-200 bg-white'}`}
                                            >
                                                <div className="flex justify-between items-center mb-1">
                                                    <span className="font-black text-sm text-slate-700">{item.date} 納品分</span>
                                                    <span className="font-mono font-black text-emerald-600">¥{item.price.toLocaleString()}</span>
                                                </div>
                                                <div className="text-[10px] text-slate-400 font-bold flex justify-between">
                                                    <span>{item.name} {item.model}</span>
                                                    <span>可能残数: {item.maxAvailable}</span>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : (
                                <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-amber-700 text-xs font-bold flex items-center gap-3">
                                    <AlertTriangle size={20} />
                                    履歴に一致する品物が見つかりませんでした。
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                <div className="p-6 border-t bg-white flex gap-3">
                    <button onClick={onClose} className="flex-1 py-4 bg-slate-100 text-slate-600 font-black rounded-2xl hover:bg-slate-200">閉じる</button>
                    <button 
                        onClick={() => onApply(resolutions)}
                        disabled={!isValid}
                        className={`flex-[2] py-4 font-black rounded-2xl shadow-xl transition-all ${isValid ? 'bg-rose-600 text-white hover:bg-rose-700 active:scale-95' : 'bg-slate-300 text-white cursor-not-allowed'}`}
                    >
                        {resolutions.filter(r => r.selectedItem).length}件を返品リストに追加
                    </button>
                </div>
            </div>
        </div>
    );
};

const generateSlipNumber = () => {
    const { year, month, day, hour, minute, second } = getJSTDateTimeParts();
    const datePart = `${year}${month}${day}`;
    const timePart = `${hour}${minute}${second}`;
    const uniqueHash = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `${datePart}-${timePart}-${uniqueHash}`;
};

const normalize = (s: string) => s.toLowerCase().trim();
const formatSiteName = (n?: string) => n?.trim() || '一般・共通';

const cleanForFirestore = (obj: any) => {
    const json = JSON.parse(JSON.stringify(obj));
    if (json.id) delete json.id;
    return json;
};

const getSlipLabel = (type: SlipType, constructionName?: string) => {
    const isGlobal = constructionName === '全現場一括集計';
    switch (type) {
        case 'outbound': return '出庫伝票 (作業・ピッキング用)';
        case 'provisional': return '仮納品書 (御納品明細)';
        case 'delivery': return '納品明細書';
        case 'invoice': return '請求明細書';
        case 'return': return '返品伝票';
        case 'reslip': return '欠品伝票(未納分)';
        case 'cover': return isGlobal ? '御請求書 (総括表)' : '御計算書 (現場総括)';
        default: return '伝票';
    }
};

const splitSlipIntoPages = (slip: Slip): Slip[] => {
    const items = slip.items || [];
    const totalNet = items.reduce((acc, i) => acc + ((i.appliedPrice || 0) * (i.deliveredQuantity ?? i.quantity)), 0);
    const totalTax = Math.round(totalNet * 0.1);
    const totalGrand = totalNet + totalTax;
    const docTotalPages = Math.max(1, Math.ceil(items.length / 16));

    if (items.length <= 16) {
        return [{
            ...slip,
            documentTotal: slip.documentTotal ?? totalNet,
            documentTax: slip.documentTax ?? totalTax,
            documentGrandTotal: slip.documentGrandTotal ?? totalGrand,
            docPageNum: (slip as any).docPageNum ?? 1,
            docTotalPages: (slip as any).docTotalPages ?? 1
        } as Slip];
    }

    const pages: Slip[] = [];
    for (let i = 0; i < items.length; i += 16) {
        const chunk = items.slice(i, i + 16);
        const chunkNet = chunk.reduce((acc, i) => acc + ((i.appliedPrice || 0) * (i.deliveredQuantity ?? i.quantity)), 0);
        const pageIdx = Math.floor(i / 16) + 1;
        pages.push({
            ...slip,
            id: `${slip.id || generateId()}-pg${pageIdx}`,
            items: chunk,
            totalAmount: chunkNet,
            documentTotal: totalNet,
            documentTax: totalTax,
            documentGrandTotal: totalGrand,
            docPageNum: pageIdx,
            docTotalPages
        } as Slip);
    }
    return pages;
};

const DeliveryTimeLabels: Record<DeliveryTime, string> = {
    morning_first: '朝一番', am: '午前中', afternoon_first: '昼一番', pm: '午後', none: '指定なし'
};

const DestLabels: Record<DeliveryDestination, string> = {
    site: '現場', factory: '工場', office: '事務所', home: 'ご自宅', bring: 'ご持参', carrier: '運送便', none: '未指定'
};

const SlipPage: React.FC<{
    slip: Slip;
    pageNum?: number;
    totalPages?: number;
    forceDisplayPrice?: boolean;
    settings: AppSettings | null;
    pricingRules?: PricingRule[];
    onUpdateSlip?: (updates: Partial<Slip>) => void;
}> = ({ slip, pageNum = 1, totalPages = 1, forceDisplayPrice = false, settings, pricingRules = [], onUpdateSlip }) => {
    const info = settings || EMPTY_COMPANY_INFO;
    const isReturn = slip.type === 'return' || (slip.items && slip.items.some(i => (i.deliveredQuantity ?? i.quantity) < 0));
    const isCover = slip.type === 'cover';

    const isGlobal = slip.constructionName === '全現場一括集計';
    const isProvisional = slip.type === 'provisional';
    const isDelivery = slip.type === 'delivery';
    const isWorkSlip = slip.type === 'outbound';
    const isInvoice = slip.type === 'invoice';
    const isDetail = isInvoice || isDelivery;

    // 表示している16件分のみの合計金額（縦計算用）
    const pageItems = useMemo(() => slip.items?.slice(0, 16) || [], [slip.items]);
    const pageTotal = useMemo(() => {
        return pageItems.reduce((acc, item) => {
            return acc + Math.round((item.appliedPrice || 0) * (item.deliveredQuantity ?? item.quantity));
        }, 0);
    }, [pageItems]);

    const prevAmt = slip.previousBillingAmount || 0;
    const payRec = slip.paymentReceived || 0;
    const carriedForward = prevAmt - payRec;
    const currentSales = isCover ? Math.round(slip.totalAmount || 0) : pageTotal;
    const currentTax = isGlobal
        ? (slip.taxAmount !== undefined ? slip.taxAmount : Math.round(currentSales * 0.1))
        : (slip.taxAmount !== undefined ? slip.taxAmount : 0);
    const currentGrandTotal = carriedForward + currentSales + currentTax;

    // 出庫・納品系の伝票か
    const isReslip = slip.type === 'reslip';
    const isDualQty = isWorkSlip || isProvisional || isReslip;

    // 金額表示のロジック
    const displayPrice = forceDisplayPrice || ['delivery', 'invoice', 'return', 'cover'].includes(slip.type);

    if (isCover) {
        return (
            <div className="bg-white p-10 text-slate-900 flex flex-col h-full w-full box-border">
                <div className="w-full border-b-4 border-slate-900 pb-4 mb-6 text-center shrink-0">
                    <h1 className="text-4xl font-serif font-bold tracking-[0.2em] mb-2">{isGlobal ? '御請求書' : '御計算書'}</h1>
                    <p className="text-slate-500 font-mono text-xs font-bold">No. {slip.slipNumber || 'SUMMARY'}</p>
                </div>
                <div className="flex flex-col flex-grow gap-4 min-h-0 overflow-hidden">
                    <div className="flex justify-between items-start shrink-0">
                        <div className="space-y-2">
                            <h2 className="text-2xl font-bold border-b-2 border-slate-800 pb-1 inline-block min-w-[300px]">{slip.customerName} 御中</h2>
                            {!isGlobal && (
                                <div className="flex flex-col gap-2 mt-2">
                                    <div className="flex items-center gap-2"><span className="bg-slate-800 text-white text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-widest">現場名</span><span className="text-xl font-bold text-slate-700 underline underline-offset-8 decoration-slate-300">{formatSiteName(slip.constructionName)}</span></div>
                                </div>
                            )}
                        </div>
                        <div className="flex gap-4 items-start text-right text-[10px]">
                            <div>
                                {!settings && (
                                    <p className="text-[9px] text-rose-600 font-bold no-print">※会社設定が未読込のため印字を控えています</p>
                                )}
                                {info.companyName && <h3 className="text-base font-bold mb-0.5">{info.companyName}</h3>}
                                {(info.postalCode || info.address) && <p>{info.postalCode} {info.address}</p>}
                                {(info.phone || info.fax) && (
                                    <p className="mt-1 font-bold">
                                        {info.phone ? `TEL: ${info.phone}` : ''}
                                        {info.phone && info.fax ? ' / ' : ''}
                                        {info.fax ? `FAX: ${info.fax}` : ''}
                                    </p>
                                )}
                                {info.invoiceNumber && <p className="font-bold">登録番号: {info.invoiceNumber}</p>}
                                <div className="mt-1 flex flex-col items-end gap-0.5">
                                    <div className="text-slate-600 flex items-center justify-end gap-2 text-[10px] font-bold">
                                        <span>請求締日:</span>
                                        <span className="font-mono">{slip.periodEnd || slip.date || getTodayJSTString()}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col flex-grow gap-4 min-h-0">
                        {/* 請求内訳テーブル */}
                        <div className="w-full shrink-0">
                            {isGlobal ? (
                                <table className="w-full border-collapse border-b-2 border-slate-900 border-x-2 border-t text-[10px]">
                                    <thead>
                                        <tr className="bg-slate-50 border-b border-slate-900">
                                            <th className="py-1 px-2 border-r border-slate-400 text-center font-bold w-[16%] text-[9px]">前回御請求額</th>
                                            <th className="py-1 px-2 border-r border-slate-400 text-center font-bold w-[16%] text-[9px]">今回御入金額</th>
                                            <th className="py-1 px-2 border-r border-slate-400 text-center font-bold w-[16%] text-[9px]">繰越残高</th>
                                            <th className="py-1 px-2 border-r border-slate-400 text-center font-bold w-[18%] text-[9px]">今回売上額(税抜)</th>
                                            <th className="py-1 px-2 border-r border-slate-400 text-center font-bold w-[14%] text-[9px]">消費税(10%)</th>
                                            <th className="py-1 px-2 text-center font-bold w-[20%] bg-slate-900 text-white text-[9px]">今回御請求額</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr className="h-10 text-center text-sm font-mono font-bold">
                                            <td className="border-r border-slate-300 px-1 relative">
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    disabled={!FEATURE_FLAGS.enableCarryOverPayment}
                                                    value={prevAmt.toLocaleString()}
                                                    onFocus={(e) => e.target.select()}
                                                    onChange={(e) => {
                                                        const val = e.target.value.replace(/,/g, '');
                                                        if (/^\d*$/.test(val)) {
                                                            onUpdateSlip?.({ previousBillingAmount: parseInt(val) || 0 });
                                                        }
                                                    }}
                                                    className={`w-full text-center bg-transparent border-none outline-none focus:ring-1 focus:ring-blue-400 rounded p-1 print:hidden font-mono font-bold ${!FEATURE_FLAGS.enableCarryOverPayment ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                    title={!FEATURE_FLAGS.enableCarryOverPayment ? FEATURE_DISABLED_MESSAGES.enableCarryOverPayment : "クリックして前回請求額を変更"}
                                                />
                                                <span className="hidden print:block">¥{prevAmt.toLocaleString()}</span>
                                            </td>
                                            <td className="border-r border-slate-300 px-1 relative">
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    disabled={!FEATURE_FLAGS.enableCarryOverPayment}
                                                    value={payRec.toLocaleString()}
                                                    onFocus={(e) => e.target.select()}
                                                    onChange={(e) => {
                                                        const val = e.target.value.replace(/,/g, '');
                                                        if (/^\d*$/.test(val)) {
                                                            onUpdateSlip?.({ paymentReceived: parseInt(val) || 0 });
                                                        }
                                                    }}
                                                    className={`w-full text-center bg-transparent border-none outline-none focus:ring-1 focus:ring-blue-400 rounded p-1 print:hidden font-mono font-bold ${!FEATURE_FLAGS.enableCarryOverPayment ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                    title={!FEATURE_FLAGS.enableCarryOverPayment ? FEATURE_DISABLED_MESSAGES.enableCarryOverPayment : "クリックして今回入金額を変更"}
                                                />
                                                <span className="hidden print:block">¥{payRec.toLocaleString()}</span>
                                            </td>
                                            <td className="border-r border-slate-300">¥{carriedForward.toLocaleString()}</td>
                                            <td className="border-r border-slate-300">¥{currentSales.toLocaleString()}</td>
                                            <td className="border-r border-slate-300">¥{currentTax.toLocaleString()}</td>
                                            <td className="bg-slate-50 text-base font-black border-slate-900 border-l-2">¥{currentGrandTotal.toLocaleString()}-</td>
                                        </tr>
                                    </tbody>
                                </table>
                            ) : (
                                <div className="flex flex-col items-center py-6 gap-2">
                                    <table className="w-[56%] border-collapse border-b-4 border-slate-900 border-x-2 border-t">
                                        <thead>
                                            <tr className="bg-slate-900 text-white">
                                                <th className="py-2 px-4 text-center font-bold text-[11px] tracking-widest">今回売上額 (税抜) / Monthly Sales Excl. Tax</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr className="h-16 text-center">
                                                <td className="text-3xl font-mono font-black text-slate-900">
                                                    ¥{currentSales.toLocaleString()}-
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                    <p className="text-[10px] font-bold text-slate-500 text-center">
                                        {(slip as any).isPartOfGlobalInvoice
                                            ? '※消費税（10%）は御請求書（総括表）にて全現場の税抜合計に対し一括計算しております（参考税額: ¥' + Math.round(currentSales * 0.1).toLocaleString() + '）'
                                            : `※参考消費税（10%）: ¥${Math.round(currentSales * 0.1).toLocaleString()} ／ 税込合計: ¥${(currentSales + Math.round(currentSales * 0.1)).toLocaleString()}`}
                                    </p>
                                </div>
                            )}
                        </div>
                        {isGlobal && slip.siteSummaries && (() => {
                            const covPageNum: number = (slip as any).coverPageNum || 1;
                            const covTotalPages: number = (slip as any).coverTotalPages || 1;
                            const pageSitesTotal = slip.siteSummaries.reduce((acc, s) => acc + (s.total || 0), 0);
                            const fmtVal = (v: number) => v < 0 ? `▲¥${Math.abs(v).toLocaleString()}` : `¥${v.toLocaleString()}`;
                            return (
                                <div className="border rounded-xl overflow-hidden shadow-sm bg-white flex flex-col">
                                    <div className="bg-slate-800 text-white px-4 py-2 text-[10px] font-bold flex justify-between tracking-widest shrink-0">
                                        <span>現場別 売上内訳 (税抜){covTotalPages > 1 ? ` [${covPageNum}/${covTotalPages}頁]` : ''}</span>
                                        <span>小計金額</span>
                                    </div>
                                    <div className="p-0 divide-y divide-slate-100">
                                        {slip.siteSummaries.map((site, idx) => (
                                            <div key={idx} className="flex justify-between text-[10px] py-1.5 px-4 hover:bg-slate-50">
                                                <span className="font-bold text-slate-700">{site.name}</span>
                                                <span className="font-mono font-bold">{fmtVal(site.total || 0)}</span>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="bg-slate-50 border-t border-slate-200 px-4 py-1.5 text-[10px] font-black flex justify-between items-center shrink-0">
                                        {covTotalPages > 1 && covPageNum < covTotalPages ? (
                                            <>
                                                <span className="text-slate-500">この頁の内訳計（次頁へ続く）</span>
                                                <span className="font-mono text-slate-700">{fmtVal(pageSitesTotal)}</span>
                                            </>
                                        ) : (
                                            <>
                                                <span className="text-slate-700">現場別内訳 合計 (税抜)</span>
                                                <span className="font-mono text-slate-900">{fmtVal(currentSales)}</span>
                                            </>
                                        )}
                                    </div>
                                    <div className="bg-white border-t border-slate-100 px-4 py-1 text-[8px] font-bold text-slate-500 shrink-0">
                                        ※消費税（10%）は適格請求書（インボイス）の端数処理ルールに基づき、全現場の税抜合計に対して総括表で一括計算しております。
                                    </div>
                                </div>
                            );
                        })()}
                        <div className="mt-auto pt-4 border-t border-slate-200 shrink-0 flex justify-between items-end gap-8">
                            <div className="flex-grow">
                                {isGlobal ? (
                                    <>
                                        <div className="font-bold text-slate-600 underline decoration-slate-300 mb-2 text-[10px]">【振込先】</div>
                                        {(info.banks || []).length > 0 ? (
                                            <div className="grid grid-cols-1 gap-y-1.5 text-[10px]">
                                                {(info.banks || []).map((bank, idx) => (
                                                    <div key={idx} className="flex items-center border-b border-slate-100 pb-1">
                                                        <div className="flex flex-col">
                                                            <span className="font-bold whitespace-nowrap">{bank.bankName} {bank.branchName}</span>
                                                            <span className="font-mono text-slate-600">{bank.accountType} {toHalfWidthAccountNumber(bank.accountNumber)} {bank.accountHolder}</span>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="text-[9px] text-rose-600 font-bold no-print">
                                                ※振込先口座が設定されていないか、設定の読込に失敗しています（誤印字防止のため空欄）
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <div className="h-20"></div> // Spacer for site cover
                                )}
                            </div>
                            {isGlobal && (
                                <table className="border-collapse border border-slate-900 w-48 text-[9px] shrink-0 mb-1">
                                    <tbody>
                                        <tr className="bg-slate-50 border-b border-slate-900">
                                            <td className="border-r border-slate-900 py-1 text-center font-bold">検印</td>
                                            <td className="border-r border-slate-900 py-1 text-center font-bold">経理</td>
                                            <td className="py-1 text-center font-bold">担当</td>
                                        </tr>
                                        <tr className="h-16">
                                            <td className="border-r border-slate-900"></td>
                                            <td className="border-r border-slate-900"></td>
                                            <td></td>
                                        </tr>
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-white pt-8 pb-6 px-10 text-slate-900 flex flex-col justify-between h-full w-full box-border">
            <div className="flex-1 overflow-hidden flex flex-col">
                <div className="flex justify-between items-end border-b-2 border-slate-900 pb-2 mb-3">
                    <h1 className={`text-2xl font-serif font-bold tracking-widest ${(isReturn && !isInvoice) ? 'text-red-700' : ''}`}>{getSlipLabel(slip.type, slip.constructionName)}</h1>
                    <div className="text-right font-mono text-xs">
                        <p className="font-bold">No. {slip.slipNumber || 'PENDING'}</p>
                        <div className="text-[10px] text-slate-600 mt-1 flex flex-col items-end gap-0.5">
                            {!isInvoice && (
                                <div className={`flex items-center justify-end gap-1 ${!slip.orderDate ? 'print:hidden' : ''}`}>
                                    <span className="font-sans font-bold text-slate-500">受注日:</span>
                                    <input 
                                        type="date" 
                                        value={slip.orderDate || ''} 
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            if (/^20\d{2}-\d{2}-\d{2}$/.test(v)) {
                                                onUpdateSlip?.({ orderDate: v });
                                            }
                                        }}
                                        className="bg-transparent border-none outline-none focus:ring-1 focus:ring-blue-400 rounded p-0.5 text-right w-24 print:hidden cursor-pointer hover:bg-slate-50 font-mono font-bold"
                                    />
                                    <span className="hidden print:inline font-mono font-bold">{slip.orderDate || ''}</span>
                                </div>
                            )}
                            <div className="flex items-center justify-end gap-1">
                                <span className="font-sans font-bold text-slate-500">{isWorkSlip ? '出庫日:' : (isInvoice ? '発行日:' : (slip.type === 'return' ? '返品日:' : '納品日:'))}</span>
                                <input 
                                    type="date" 
                                    value={slip.date || ''} 
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        if (/^20\d{2}-\d{2}-\d{2}$/.test(v)) {
                                            onUpdateSlip?.({ date: v });
                                        }
                                    }}
                                    className="bg-transparent border-none outline-none focus:ring-1 focus:ring-blue-400 rounded p-0.5 text-right w-24 print:hidden cursor-pointer hover:bg-slate-50 font-mono font-bold"
                                />
                                <span className="hidden print:inline font-mono font-bold">{slip.date || ''}</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="flex justify-between items-start mb-3">
                    <div className="w-[60%]">
                        <h2 className="text-xl font-bold underline underline-offset-4 mb-3">{slip.customerName} 御中</h2>
                        <div className="flex items-center gap-2 mb-2"><span className="text-[9px] font-bold border border-slate-400 px-1 rounded bg-slate-50 uppercase">現場</span><span className="font-bold text-base">{formatSiteName(slip.constructionName)}</span></div>
                        <div className="text-[10px] space-y-1 text-slate-600 font-medium">
                            <p>【配送先】 {DestLabels[slip.deliveryDestination]} / {DeliveryTimeLabels[slip.deliveryTime]}</p>
                            <div className="flex gap-4">
                                <p>【発注者】 {slip.orderingPerson || '未指定'} 様</p>
                                {slip.customerOrderNumber && <p>【注文番号】 {slip.customerOrderNumber}</p>}
                            </div>
                        </div>
                    </div>
                    <div className="w-[40%] text-right text-[10px]">
                        {!settings && (
                            <p className="text-[9px] text-rose-600 font-bold no-print">※会社設定が未読込のため印字を控えています</p>
                        )}
                        {info.companyName && <h3 className="text-sm font-bold mb-1">{info.companyName}</h3>}
                        {(info.postalCode || info.address) && <p>{info.postalCode} {info.address}</p>}
                        {(info.phone || info.fax) && (
                            <p className="mt-1 font-bold">
                                {info.phone ? `TEL: ${info.phone}` : ''}
                                {info.phone && info.fax ? ' / ' : ''}
                                {info.fax ? `FAX: ${info.fax}` : ''}
                            </p>
                        )}
                        {info.email && <p className="font-bold">Email: {info.email}</p>}
                        {info.invoiceNumber && <p className="mt-1 font-black">登録番号: {info.invoiceNumber}</p>}
                        <div className="mt-1 font-bold">受付担当: {slip.receivingPerson || '本部'}</div>
                    </div>
                </div>
                <table className="w-full border-collapse table-fixed text-[10px] border-2 border-slate-900">
                    <thead>
                        <tr className="bg-slate-100 border-b-2 border-slate-900">
                            <th className="py-1 px-1 w-[4%] border-r border-slate-900 text-center">No</th>
                            {isDetail && <th className="py-1 px-1 w-[10%] border-r border-slate-900 text-center text-[8px] leading-tight text-slate-500">受注日<br/><span className="text-slate-900 font-bold">納品日</span></th>}
                            <th className={`py-1 px-2 text-left border-r border-slate-900 ${isDetail ? 'w-[26%]' : 'w-[32%]'}`}>品名 / メーカー</th>
                            <th className={`py-1 px-2 text-left border-r border-slate-900 ${displayPrice ? 'w-[25%]' : 'w-[40%]'}`}>型式 / 寸法</th>
                            {isDualQty ? (
                                <>
                                    <th className="py-1 px-2 text-right w-[10%] border-r border-slate-900">受注数</th>
                                    <th className={`py-1 px-2 text-center w-[10%] border-slate-900 ${displayPrice ? 'border-r' : ''}`}>{isWorkSlip ? '出庫数' : '納品数'}</th>
                                </>
                            ) : (
                                <th className={`py-1 px-2 text-right w-[10%] border-slate-900 ${displayPrice ? 'border-r' : ''}`}>数量</th>
                            )}
                            {displayPrice && <th className="py-1 px-2 text-right w-[10%] border-r border-slate-900">単価</th>}
                            {displayPrice && <th className="py-1 px-2 text-right w-[15%]">金額</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {Array.from({ length: 16 }).map((_, idx) => {
                            const item = slip.items?.[idx];
                            const orderedQty = item ? item.quantity : 0;
                            const deliveredQty = item ? (isWorkSlip ? null : (item.deliveredQuantity ?? item.quantity)) : null;
                            
                            let effectivePrice = item?.appliedPrice || 0;
                            const amount = item ? (effectivePrice * (item.deliveredQuantity ?? item.quantity)) : 0;

                            const isLastRow = idx === 15;
                            return (
                                <tr key={idx} className={`${isLastRow ? '' : 'border-b'} h-[10mm] border-slate-200 ${orderedQty < 0 ? 'bg-red-50 text-red-600 font-bold' : ''}`}>
                                    <td className="text-center border-r">{idx + 1}</td>
                                    {isDetail && (
                                        <td className="text-center border-r font-mono text-[9px] py-0.5">
                                            <div className="text-[8px] text-slate-500 leading-none">{item ? (item.orderDate?.slice(5).replace('-', '/') || '') : ''}</div>
                                            <div className="font-bold leading-none mt-1">{item ? ((item.date || (slip.type !== 'invoice' ? slip.date : '')) || '').slice(5).replace('-', '/') : ''}</div>
                                        </td>
                                    )}
                                    <td className="px-2 border-r truncate font-bold">
                                        <div className="flex items-center gap-1">
                                            {item?.itemKind && (
                                                <span className="text-[7px] bg-slate-100 text-slate-700 font-bold px-1 rounded border border-slate-300 print:hidden shrink-0">
                                                    {item.itemKind}
                                                </span>
                                            )}
                                            <span className="truncate">{item?.name || ''}</span>
                                        </div>
                                        {item?.manufacturer && <div className="text-[8px] text-slate-500 font-normal leading-tight">{item.manufacturer}</div>}
                                        {item?.sourceSlipNo && <div className="text-[7px] text-slate-400 font-mono leading-none mt-0.5">伝票: {item.sourceSlipNo}</div>}
                                    </td>
                                    <td className="px-2 border-r truncate">{item ? `${item.model} ${item.dimensions}` : ''}</td>

                                    {isDualQty ? (
                                        <>
                                            <td className={`px-2 text-right border-r font-mono ${isProvisional ? 'text-slate-500' : ''}`}>
                                                {item ? (orderedQty < 0 ? `▲${Math.abs(orderedQty).toLocaleString()}` : orderedQty.toLocaleString()) : ''}
                                            </td>
                                            <td className={`px-2 text-center font-mono font-black ${!item ? '' : (deliveredQty === null ? 'bg-slate-50' : (deliveredQty !== orderedQty ? 'text-rose-600' : ''))} ${displayPrice ? 'border-r' : ''}`}>
                                                {item ? (deliveredQty === null ? '' : (deliveredQty < 0 ? `▲${Math.abs(deliveredQty).toLocaleString()}` : deliveredQty.toLocaleString())) : ''}
                                            </td>
                                        </>
                                    ) : (
                                        <td className={`px-2 text-right font-mono ${displayPrice ? 'border-r' : ''}`}>
                                            {item ? (orderedQty < 0 ? `▲${Math.abs(orderedQty).toLocaleString()}` : orderedQty.toLocaleString()) : ''}
                                        </td>
                                    )}

                                    {displayPrice && <td className="px-2 text-right border-r font-mono">{item ? `¥${(effectivePrice || 0).toLocaleString()}` : ''}</td>}
                                    {displayPrice && <td className="px-2 text-right font-mono font-bold">{item ? (amount < 0 ? `▲¥${Math.abs(amount).toLocaleString()}` : `¥${amount.toLocaleString()}`) : ''}</td>}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                <div className={`mt-auto ${isDetail ? 'pt-4' : 'pt-2'} flex justify-between items-end gap-4`}>
                    <div className="flex-grow">
                        {slip.note && (
                            <div className="p-2.5 border-2 border-slate-300 rounded-[1rem] text-[10px] text-slate-700 min-h-[14mm]">
                                <div className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-0.5 leading-none">備考 / Memo</div>
                                <div className="whitespace-pre-wrap leading-snug">{slip.note}</div>
                            </div>
                        )}
                    </div>

                    {displayPrice && (() => {
                        const docPageNum: number = (slip as any).docPageNum || 1;
                        const docTotalPages: number = (slip as any).docTotalPages || 1;
                        const isMultiPageDoc = docTotalPages > 1;
                        const isFinalDocPage = docPageNum >= docTotalPages;
                        const docTotal = slip.documentTotal !== undefined ? slip.documentTotal : pageTotal;
                        const fmtYen = (v: number) => v < 0 ? `▲¥${Math.abs(v).toLocaleString()}` : `¥${v.toLocaleString()}`;

                        if (isMultiPageDoc && !isFinalDocPage) {
                            return (
                                <div className="border-2 border-slate-800 p-2 bg-slate-50 min-w-[220px] shadow-sm">
                                    <div className="flex justify-between items-baseline gap-4 text-xs font-black text-slate-800">
                                        <span className="text-slate-600">ページ小計 (税抜) [{docPageNum}/{docTotalPages}頁]</span>
                                        <span className="font-mono text-sm">{fmtYen(pageTotal)}</span>
                                    </div>
                                    <div className="text-[8px] font-bold text-slate-500 text-right mt-1 border-t border-slate-200 pt-0.5">
                                        ※全体の税抜合計は最終頁({docTotalPages}頁目)に記載
                                    </div>
                                </div>
                            );
                        }

                        return (
                            <div className="border-2 border-slate-800 p-2 bg-slate-50 min-w-[200px] shadow-sm">
                                {isDetail ? (
                                    <div className="space-y-1">
                                        {isMultiPageDoc && (
                                            <div className="flex justify-between items-baseline gap-4 text-[9px] font-bold text-slate-500 border-b border-slate-200 pb-0.5 mb-1">
                                                <span>この頁の小計 (税抜) [{docPageNum}/{docTotalPages}頁]</span>
                                                <span className="font-mono">{fmtYen(pageTotal)}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-base pt-1 font-black text-slate-900 gap-4">
                                            <span className="text-slate-700">税抜合計金額 (10%対象)</span>
                                            <span className="font-mono underline underline-offset-2 decoration-double decoration-slate-900">{fmtYen(docTotal)}</span>
                                        </div>
                                        {(slip as any).isPartOfGlobalInvoice && (
                                            <div className="text-[8px] font-bold text-slate-500 text-right pt-0.5">
                                                ※消費税は御請求書（総括表）にて一括計算
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                        <div className="flex justify-between items-center gap-3 font-bold text-[8px] border-b border-slate-300 pb-1 mb-1 text-slate-500 uppercase tracking-widest">
                                            <span>御計算金額 (税抜)</span>
                                            {isMultiPageDoc && (
                                                <span className="font-mono text-slate-600 normal-case tracking-normal">
                                                    (この頁小計 [{docPageNum}/{docTotalPages}頁]: {fmtYen(pageTotal)})
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-xl font-mono font-black text-center">{fmtYen(docTotal)}</div>
                                    </>
                                )}
                            </div>
                        );
                    })()}
                </div>

                {!isDetail && (
                    <div className="pt-2 flex justify-end gap-0">
                        {isWorkSlip ? (
                            <table className="border-collapse border-2 border-slate-900 w-full text-[8px] h-24">
                                <tbody>
                                    <tr className="bg-slate-50 border-b border-slate-900">
                                        <td className="border-r border-slate-900 py-1 font-black text-center w-[33%]">出庫担当者 (S)</td>
                                        <td className="border-r border-slate-900 py-1 font-black text-center w-[33%]">配送担当者 (D)</td>
                                        <td className="py-1 font-black text-center w-[34%] text-blue-800 bg-blue-50/20">お客様引取</td>
                                    </tr>
                                    <tr className="h-20">
                                        <td className="border-r border-slate-900"></td>
                                        <td className="border-r border-slate-900"></td>
                                        <td className="bg-white"></td>
                                    </tr>
                                </tbody>
                            </table>
                        ) : (
                            <table className="border-collapse border-2 border-slate-900 w-full text-[8px] h-24">
                                <tbody>
                                    <tr className="bg-slate-50 border-b border-slate-900">
                                        <td className="border-r border-slate-900 py-1 font-black text-center w-1/4 text-slate-400">出庫印</td>
                                        <td className="border-r border-slate-900 py-1 font-black text-center w-1/4 text-slate-400">配送印</td>
                                        <td className="border-r border-slate-900 py-1 font-black text-center w-1/4">受領 (直接引取)</td>
                                        <td className="py-1 font-black text-center w-1/4 text-blue-800 bg-blue-50/20">現場荷受サイン (受領印)</td>
                                    </tr>
                                    <tr className="h-20 text-center align-middle">
                                        <td className="border-r border-slate-900 group relative">
                                            <input
                                                value={slip.issuerPerson || ''}
                                                onChange={e => onUpdateSlip?.({ issuerPerson: e.target.value })}
                                                placeholder="出庫者"
                                                className="absolute inset-0 w-full h-full opacity-0 focus:opacity-100 hover:opacity-10 dark:hover:opacity-30 bg-white/80 text-center font-black z-10 outline-none text-[10px] print:hidden"
                                            />
                                            {slip.issuerPerson && (
                                                <div className="inline-block border-2 border-red-500 text-red-500 rounded-full w-14 h-14 flex items-center justify-center font-black text-xs rotate-[-12deg] shadow-sm transform transition-transform">
                                                    {slip.issuerPerson}
                                                </div>
                                            )}
                                        </td>
                                        <td className="border-r border-slate-900 group relative">
                                            <input
                                                value={slip.deliveryPerson || ''}
                                                onChange={e => onUpdateSlip?.({ deliveryPerson: e.target.value })}
                                                placeholder="配送者"
                                                className="absolute inset-0 w-full h-full opacity-0 focus:opacity-100 hover:opacity-10 dark:hover:opacity-30 bg-white/80 text-center font-black z-10 outline-none text-[10px] print:hidden"
                                            />
                                            {slip.deliveryPerson && (
                                                <div className="inline-block border-2 border-red-500 text-red-500 rounded-full w-14 h-14 flex items-center justify-center font-black text-xs rotate-[-12deg] shadow-sm transform transition-transform">
                                                    {slip.deliveryPerson}
                                                </div>
                                            )}
                                        </td>
                                        <td className="border-r border-slate-900 group relative">
                                            <input
                                                value={slip.receiverPerson || ''}
                                                onChange={e => onUpdateSlip?.({ receiverPerson: e.target.value })}
                                                placeholder="受領者"
                                                className="absolute inset-0 w-full h-full opacity-0 focus:opacity-100 hover:opacity-10 dark:hover:opacity-30 bg-white/80 text-center font-black z-10 outline-none text-[10px] print:hidden"
                                            />
                                            {slip.receiverPerson && (
                                                <div className="inline-block border-2 border-red-500 text-red-500 rounded-full w-14 h-14 flex items-center justify-center font-black text-xs rotate-[-12deg] shadow-sm transform transition-transform">
                                                    {slip.receiverPerson}
                                                </div>
                                            )}
                                        </td>
                                        <td className="bg-white"></td>
                                    </tr>
                                </tbody>
                            </table>
                        )}
                    </div>
                )}
            </div>
            <div className="text-[8px] text-slate-400 flex justify-between font-mono mt-4 shrink-0">
                <span>{isWorkSlip ? 'WAREHOUSE OPERATION SLIP - PICKING LIST' : 'PROVISIONAL DELIVERY NOTE - RECEIPT'} / {slip.slipNumber || 'PENDING'}</span>
                {pageNum && <span>Page {pageNum} / {totalPages}</span>}
            </div>
        </div>
    );
};
const CartItemRow = React.memo(({
    item,
    index,
    activeMode,
    onUpdateCart,
    handleRegisterToMaster,
    onDelete,
    isProvEdit,
    onPreviewSourceSlips,
    liveAvailableQuantity,
    liveCartRemainingQuantity,
    liveBucketCartTotal,
    liveSourceSlipNos
}: {
    item: SlipItem,
    index: number,
    activeMode: 'sales' | 'return',
    onUpdateCart: React.Dispatch<React.SetStateAction<SlipItem[]>>,
    handleRegisterToMaster: (item: SlipItem) => void,
    onDelete: (index: number) => void,
    isProvEdit?: boolean,
    onPreviewSourceSlips?: (slipNos: string[]) => void,
    liveAvailableQuantity?: number,
    liveCartRemainingQuantity?: number,
    liveBucketCartTotal?: number,
    liveSourceSlipNos?: string[]
}) => {
    const isReturn = activeMode === 'return';
    const [isNoteOpen, setIsNoteOpen] = useState(!!item.slipItemNote);
    const [localQty, setLocalQty] = useState(item.quantity === 0 ? '' : item.quantity.toString());

    useEffect(() => {
        if (parseInt(localQty) !== item.quantity && localQty !== '-') {
            setLocalQty(item.quantity.toString());
        }
    }, [item.quantity]);

    const bucketLimit = liveAvailableQuantity !== undefined ? liveAvailableQuantity : (item as any).availableQuantity;
    const bucketCartTotal = liveBucketCartTotal !== undefined ? liveBucketCartTotal : Math.abs(item.quantity || 0);
    const remainingAfterCart = liveCartRemainingQuantity !== undefined
        ? liveCartRemainingQuantity
        : (typeof bucketLimit === 'number' ? bucketLimit - Math.abs(item.quantity || 0) : undefined);

    const historyInfo = (item as any).historyMonth ? {
        month: (item as any).historyMonth,
        limit: bucketLimit,
        available: remainingAfterCart !== undefined ? remainingAfterCart : bucketLimit,
        cartTotal: bucketCartTotal,
        sourceSlipNos: ((item as any).sourceSlipNos as string[] | undefined) || liveSourceSlipNos || []
    } : null;

    const isExceeding = Boolean(
        isReturn &&
        historyInfo &&
        (remainingAfterCart !== undefined
            ? remainingAfterCart < 0
            : Math.abs(item.quantity || 0) > (historyInfo.limit ?? 0))
    );

    return (
        <Draggable draggableId={item.id} index={index}>
            {(provided, snapshot) => (
                <tr
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    className={`group transition-all ${snapshot.isDragging ? 'bg-blue-100 shadow-xl' : 'hover:bg-slate-50'} ${isExceeding ? 'bg-rose-50' : ''}`}
                    style={provided.draggableProps.style}
                >
                    <td className="w-8 text-center">
                        <div className="flex flex-col items-center gap-1">
                            <GripVertical size={16} className="text-slate-300 mx-auto" />
                            <div className="text-[8px] font-mono text-slate-300 transform -rotate-90 origin-center translate-y-2">#{index + 1}</div>
                        </div>
                    </td>
                    <td className="py-4">
                        <div className="flex flex-col gap-1.5">
                            <input
                                value={item.name}
                                onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, name: e.target.value } : pi))}
                                placeholder="品名"
                                className={`w-full bg-transparent border-b border-transparent font-bold ${isReturn ? 'text-rose-900' : 'text-slate-800'} outline-none`}
                            />
                            <div className="grid grid-cols-2 gap-2">
                                <input
                                    value={item.manufacturer || ''}
                                    onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, manufacturer: e.target.value } : pi))}
                                    placeholder="メーカー"
                                    className="text-xs font-bold text-slate-700 bg-white/50 border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-400"
                                />
                                <input
                                    value={item.model || ''}
                                    onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, model: e.target.value } : pi))}
                                    placeholder="型式"
                                    className="text-xs font-bold text-slate-700 bg-white/50 border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-400"
                                />
                                <input
                                    value={item.dimensions || ''}
                                    onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, dimensions: e.target.value } : pi))}
                                    placeholder="寸法"
                                    className="col-span-2 text-xs font-bold text-slate-700 bg-white/50 border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-400"
                                />
                            </div>
                            <div className="flex items-center gap-1 mt-1">
                                {isReturn ? (
                                    historyInfo ? (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <span className="px-1.5 py-0.5 bg-rose-100 text-[8px] font-black text-rose-600 rounded border border-rose-200 uppercase tracking-tighter">
                                                {historyInfo.month} 納品分
                                            </span>
                                            <span className={`px-1.5 py-0.5 ${isExceeding ? 'bg-rose-600 text-white border-rose-600' : 'bg-slate-100 text-slate-500 border-slate-200'} text-[8px] font-black rounded border`}>
                                                {isExceeding && typeof historyInfo.available === 'number' && historyInfo.available < 0
                                                    ? `返品可能残: 0（${Math.abs(historyInfo.available)}超過）`
                                                    : `返品可能残: ${historyInfo.available ?? 0}`}
                                            </span>
                                            {historyInfo.sourceSlipNos && historyInfo.sourceSlipNos.length > 0 && (
                                                <>
                                                    <span className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-[8px] font-mono font-bold rounded border border-slate-200">
                                                        元伝票: {historyInfo.sourceSlipNos.slice(0, 2).join(', ')}{historyInfo.sourceSlipNos.length > 2 ? ` 他${historyInfo.sourceSlipNos.length - 2}件` : ''}
                                                    </span>
                                                    {onPreviewSourceSlips && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onPreviewSourceSlips(historyInfo.sourceSlipNos!)}
                                                            className="px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-600 text-[8px] font-black rounded border border-blue-200 flex items-center gap-0.5 transition-colors"
                                                            title="納品時の仮納品書・納品書をプレビュー確認"
                                                        >
                                                            <FileText size={9} /> 納品書確認
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    ) : (
                                        <span className="px-1.5 py-0.5 bg-amber-50 text-[8px] font-black text-amber-600 rounded border border-amber-200">履歴外アイテム</span>
                                    )
                                ) : (
                                    <span className="px-1.5 py-0.5 bg-slate-100 text-[8px] font-black text-slate-400 rounded border border-slate-200">通常入力</span>
                                )}
                                {item.slipItemNote && (
                                    <span className="px-1.5 py-0.5 bg-amber-100 text-[8px] font-black text-amber-600 rounded border border-amber-200 flex items-center gap-1">
                                        <MessageSquare size={10} /> メモあり
                                    </span>
                                )}
                            </div>
                            {isNoteOpen && (
                                <div className="mt-2 animate-in slide-in-from-top-1 duration-200">
                                    <div className="relative group/note">
                                        <MessageSquare size={14} className="absolute left-3 top-3 text-amber-400" />
                                        <textarea
                                            value={item.slipItemNote || ''}
                                            onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, slipItemNote: e.target.value } : pi))}
                                            placeholder="単価調整の理由など（例：傷あり特価、旧材処分など）"
                                            className="w-full pl-9 pr-4 py-2 bg-amber-50/50 border border-amber-100 rounded-xl text-[11px] font-bold text-amber-900 outline-none focus:ring-2 focus:ring-amber-200 transition-all min-h-[60px] placeholder:text-amber-300"
                                        />
                                        <button 
                                            onClick={() => setIsNoteOpen(false)} 
                                            className="absolute right-2 top-2 p-1 text-amber-400 hover:text-amber-600 opacity-0 group-hover/note:opacity-100 transition-opacity"
                                        >
                                            <X size={12} />
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </td>
                    <td className="text-center align-top pt-4">
                        <div className="relative flex flex-col gap-2">
                            <div className="flex items-center gap-1 w-full">
                                {isProvEdit && <span className="text-[10px] text-slate-500 whitespace-nowrap w-8 text-right font-bold">受注:</span>}
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={localQty}
                                    onChange={e => {
                                        const val = e.target.value;
                                        if (val === '' || val === '-' || /^-?\d*$/.test(val)) {
                                            let n = parseInt(val);
                                            if (!isNaN(n)) {
                                                if (isReturn && n > 0) {
                                                    n = -n;
                                                }
                                                setLocalQty(n.toString());
                                                onUpdateCart(p => p.map(pi => {
                                                    if (pi.id !== item.id) return pi;
                                                    const syncDeliv = isProvEdit && ((pi as any)._isNewRow || pi.deliveredQuantity === undefined) && !(pi as any)._deliveredManual;
                                                    return { ...pi, quantity: n, ...(syncDeliv ? { deliveredQuantity: n } : {}) };
                                                }));
                                            } else if (val === '') {
                                                setLocalQty('');
                                                onUpdateCart(p => p.map(pi => {
                                                    if (pi.id !== item.id) return pi;
                                                    const syncDeliv = isProvEdit && ((pi as any)._isNewRow || pi.deliveredQuantity === undefined) && !(pi as any)._deliveredManual;
                                                    return { ...pi, quantity: 0, ...(syncDeliv ? { deliveredQuantity: 0 } : {}) };
                                                }));
                                            } else if (val === '-') {
                                                setLocalQty('-');
                                            }
                                        }
                                    }}
                                    onWheel={e => (e.target as HTMLElement).blur()}
                                    className={`w-full py-2 border rounded-xl text-center font-black bg-slate-50 outline-none no-spin-buttons ${isExceeding ? 'border-rose-500 text-rose-600 animate-pulse' : 'focus:border-blue-400'}`}
                                />
                            </div>
                            {isProvEdit && (
                                <div className="flex items-center gap-1 w-full">
                                    <span className="text-[10px] text-emerald-600 whitespace-nowrap w-8 text-right font-bold">実出庫:</span>
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        value={item.deliveredQuantity ?? item.quantity}
                                        onChange={e => {
                                            const val = e.target.value;
                                            if (val === '' || val === '-' || /^-?\d*$/.test(val)) {
                                                const n = parseInt(val);
                                                if (!isNaN(n)) {
                                                    onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, deliveredQuantity: n, _deliveredManual: true } as any : pi));
                                                } else if (val === '') {
                                                    onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, deliveredQuantity: 0, _deliveredManual: true } as any : pi));
                                                }
                                            }
                                        }}
                                        className="w-full py-1 border border-emerald-200 rounded-lg text-center font-black bg-emerald-50 text-emerald-700 outline-none focus:border-emerald-400 text-xs no-spin-buttons"
                                    />
                                </div>
                            )}
                            {isProvEdit && (
                                <div className="flex items-center gap-1 w-full">
                                    <span className="text-[10px] text-emerald-600 whitespace-nowrap w-8 text-right font-bold">納品日:</span>
                                    <input
                                        type="date"
                                        value={item.date || ''}
                                        onChange={e => {
                                            onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, date: e.target.value } : pi));
                                        }}
                                        className="w-full py-1 border border-emerald-200 rounded-lg text-center font-bold bg-emerald-50 text-emerald-700 outline-none focus:border-emerald-400 text-[10px]"
                                    />
                                </div>
                            )}
                            {isExceeding && historyInfo && (
                                <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-rose-600 text-white text-[8px] px-2 py-1 rounded whitespace-nowrap shadow-lg z-50">
                                    実績超過！可能数: {historyInfo.limit ?? 0}（入力計: {historyInfo.cartTotal}）
                                </div>
                            )}
                        </div>
                    </td>
                    <td className="text-center">
                        <div className="flex flex-col items-center gap-1">
                            <div className="flex flex-col items-center -space-y-0.5 mb-1 text-[9px] font-black tracking-tighter">
                                <div className="text-slate-400">標準: ¥{(item.sellingPrice || 0).toLocaleString()}</div>
                                {item.listPrice > 0 && <div className="text-slate-300">定価: ¥{item.listPrice.toLocaleString()}</div>}
                                {(item.appliedPrice ?? 0) <= 0 && !(item.name || '').includes('【調整品目】') && (
                                    <div className="text-rose-600 bg-rose-100 border border-rose-200 px-1.5 py-0.5 rounded mt-0.5">⚠️ 単価 ¥0（未設定）</div>
                                )}
                                {(item.costPrice || 0) > 0 && (item.appliedPrice ?? 0) > 0 && (item.appliedPrice ?? 0) < (item.costPrice || 0) && !(item.name || '').includes('【調整品目】') && (
                                    <div className="text-rose-700 bg-amber-100 border border-rose-300 px-1.5 py-0.5 rounded mt-0.5">⚠️ 原価割れ（仕入 ¥{(item.costPrice || 0).toLocaleString()}）</div>
                                )}
                            </div>
                            <input
                                type="number"
                                value={item.appliedPrice || 0}
                                onChange={e => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, appliedPrice: parseInt(e.target.value) || 0, _priceLocked: true } as any : pi))}
                                onWheel={e => (e.target as HTMLElement).blur()}
                                className={`w-full py-2 border rounded-xl text-center font-black outline-none focus:ring-2 no-spin-buttons ${(item.appliedPrice ?? 0) <= 0 && !(item.name || '').includes('【調整品目】') ? 'border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-400' : ((item.costPrice || 0) > 0 && (item.appliedPrice ?? 0) > 0 && (item.appliedPrice ?? 0) < (item.costPrice || 0) && !(item.name || '').includes('【調整品目】')) ? 'border-amber-400 bg-amber-50 text-rose-700 focus:ring-amber-400' : 'bg-slate-50 text-emerald-600 focus:ring-emerald-500'}`}
                            />
                            <div className="flex items-center gap-1 mt-1">
                                <button 
                                    onClick={() => setIsNoteOpen(!isNoteOpen)}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[9px] font-black transition-all ${isNoteOpen ? 'bg-amber-100 text-amber-600' : 'text-slate-300 hover:text-amber-400 hover:bg-amber-50'}`}
                                >
                                    <MessageSquare size={12} />
                                    {isNoteOpen ? '閉じる' : 'メモ'}
                                </button>
                                <button 
                                    onClick={() => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, name: pi.name.includes('※特値') ? pi.name.replace(' ※特値', '').replace('※特値', '').trim() : `${pi.name} ※特値` } : pi))}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[9px] font-black transition-all ${item.name.includes('※特値') ? 'bg-rose-100 text-rose-600' : 'text-slate-300 hover:text-rose-400 hover:bg-rose-50'}`}
                                >
                                    <Sparkles size={12} />
                                    特値
                                </button>
                                <button 
                                    onClick={() => onUpdateCart(p => p.map(pi => pi.id === item.id ? { ...pi, name: pi.name.includes('※市内手配品') ? pi.name.replace(' ※市内手配品', '').replace('※市内手配品', '').trim() : `${pi.name} ※市内手配品` } : pi))}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[9px] font-black transition-all ${item.name.includes('※市内手配品') ? 'bg-blue-100 text-blue-600' : 'text-slate-300 hover:text-blue-400 hover:bg-blue-50'}`}
                                >
                                    <MapPin size={12} />
                                    市内手配
                                </button>
                            </div>
                        </div>
                    </td>
                    <td className="text-right">
                        <button onClick={() => onDelete(index)} className="p-2 text-rose-300 hover:text-rose-500">
                            <Trash2 size={18} />
                        </button>
                    </td>
                </tr>
            )}
        </Draggable>
    );
});

export const SlipManager: React.FC<{
    mode: 'sales' | 'return';
    initialTab?: 'create' | 'pending' | 'reslip' | 'history';
    onClose: () => void;
    onClearDefaultSite?: () => void;
    cart: SlipItem[];
    onUpdateCart: React.Dispatch<React.SetStateAction<SlipItem[]>>;
    onClearCart: () => void;
    defaultCustomer: string | null;
    defaultSite?: string | null;
    customers: Customer[];
    pricingRules: PricingRule[];
    masterItems: MaterialItem[];
    settings: AppSettings | null;
    onTabChange?: (tab: 'create' | 'pending' | 'reslip' | 'history') => void;
    onEditModeChange?: (isEditing: boolean) => void;
}> = ({ mode, initialTab = 'create', onClose, onClearDefaultSite, cart, onUpdateCart, onClearCart, defaultCustomer, defaultSite, customers, pricingRules, masterItems, settings, onTabChange, onEditModeChange }) => {
    const [activeTab, setActiveTab] = useState<'create' | 'pending' | 'reslip' | 'history'>(initialTab);
    const [activeMode, setActiveMode] = useState<'sales' | 'return'>(mode);

    const handleTabChange = (tab: 'create' | 'pending' | 'reslip' | 'history') => {
        setActiveTab(tab);
        if (onTabChange) onTabChange(tab);
    };
    const [slips, setSlips] = useState<Slip[]>([]);
    
    const [rawPrintingSlips, setRawPrintingSlips] = useState<Slip[]>([]);
    const printingSlips = useMemo(() => {
        const result: Slip[] = [];
        rawPrintingSlips.forEach(slip => {
            if (slip.type === 'cover') {
                const maxSitesPerCover = 15;
                if (slip.constructionName === '全現場一括集計' && slip.siteSummaries && slip.siteSummaries.length > maxSitesPerCover) {
                    const covTotalPages = Math.ceil(slip.siteSummaries.length / maxSitesPerCover);
                    for (let i = 0; i < slip.siteSummaries.length; i += maxSitesPerCover) {
                        const pageIdx = Math.floor(i / maxSitesPerCover) + 1;
                        const { snapshotPages: _sp, ...restSlip } = slip as any;
                        result.push({
                            ...restSlip,
                            id: pageIdx === 1 ? slip.id : `${slip.id || 'cover'}-pg${pageIdx}`,
                            siteSummaries: slip.siteSummaries.slice(i, i + maxSitesPerCover),
                            coverPageNum: pageIdx,
                            coverTotalPages: covTotalPages
                        } as Slip);
                    }
                    return;
                }
                result.push({
                    ...slip,
                    coverPageNum: (slip as any).coverPageNum ?? 1,
                    coverTotalPages: (slip as any).coverTotalPages ?? 1
                } as Slip);
                return;
            }
            const limit = 16;
            if (!slip.items || slip.items.length <= limit) {
                const net = slip.documentTotal ?? slip.items?.reduce((acc, i) => acc + ((i.appliedPrice || 0) * (i.deliveredQuantity ?? i.quantity)), 0) ?? slip.totalAmount ?? 0;
                const tax = slip.documentTax ?? Math.round(net * 0.1);
                const grand = slip.documentGrandTotal ?? (net + tax);
                result.push({
                    ...slip,
                    documentTotal: net,
                    documentTax: tax,
                    documentGrandTotal: grand,
                    docPageNum: (slip as any).docPageNum ?? 1,
                    docTotalPages: (slip as any).docTotalPages ?? 1
                } as Slip);
                return;
            }
            result.push(...splitSlipIntoPages(slip));
        });
        return result;
    }, [rawPrintingSlips]);
    const setPrintingSlips = setRawPrintingSlips;

    const [confirmingOutbound, setConfirmingOutbound] = useState<Slip | null>(null);
    const [actualQuantities, setActualQuantities] = useState<Record<string, number>>({});
    const [issuerName, setIssuerName] = useState('');
    const [editingSlipId, setEditingSlipId] = useState<string | null>(null);
    const [preEditTab, setPreEditTab] = useState<'create' | 'pending' | 'reslip' | 'history'>('pending');
    const [deletingSlipId, setDeletingSlipId] = useState<string | null>(null);
    // 欠品分再作成時：保存完了後に削除する元の欠品伝票ID
    const [reslipToDeleteId, setReslipToDeleteId] = useState<string | null>(null);

    useEffect(() => {
        if (onEditModeChange) onEditModeChange(!!editingSlipId);
    }, [editingSlipId, onEditModeChange]);
    const [previewScale, setPreviewScale] = useState(1);
    const [forceDisplayPrice, setForceDisplayPrice] = useState(false);

    useEffect(() => {
        if (rawPrintingSlips.length === 0) {
            setForceDisplayPrice(false);
        }
    }, [rawPrintingSlips.length]);

    useEffect(() => {
        const handleResize = () => {
            const availableWidth = window.innerWidth - 64;
            const availableHeight = window.innerHeight - 100;
            const a4Width = 794;
            const a4Height = 1123;

            const scaleW = availableWidth / a4Width;
            const scaleH = availableHeight / a4Height;

            setPreviewScale(Math.min(scaleW, scaleH, 1.2));
        };
        window.addEventListener('resize', handleResize);
        handleResize();
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const initialCartReturnItem = !defaultCustomer && !defaultSite && cart.length > 0
        ? cart.find(c => (c as any).rawCustomerName || (c as any).rawSiteName) as any
        : undefined;
    const [customerName, setCustomerName] = useState<string>(defaultCustomer || initialCartReturnItem?.rawCustomerName || '');
    const [siteName, setSiteName] = useState(defaultSite || initialCartReturnItem?.rawSiteName || '');
    const [orderingPerson, setOrderingPerson] = useState('');
    const [customerOrderNumber, setCustomerOrderNumber] = useState('');
    const [receivingPerson, setReceivingPerson] = useState('');
    const [slipDate, setSlipDate] = useState(getTodayJSTString());
    const [orderDate, setOrderDate] = useState(getTodayJSTString());
    const [time, setTime] = useState<DeliveryTime>('none');
    const [dest, setDest] = useState<DeliveryDestination>('none');
    const [note, setNote] = useState('');

    const [showSuggestions, setShowSuggestions] = useState(false);
    const [showSiteSuggestions, setShowSiteSuggestions] = useState(false);
    const [itemSearchQuery, setItemSearchQuery] = useState('');
    const [suggestionLimit, setSuggestionLimit] = useState(100);
    const [showItemSuggestions, setShowItemSuggestions] = useState(false);
    const [isScanning, setIsScanning] = useState(false);

    const [targetMonth, setTargetMonth] = useState<string>(getTodayJSTMonthString());
    const [historySearchQuery, setHistorySearchQuery] = useState('');
    const [expandedCustomers, setExpandedCustomers] = useState<Set<string>>(new Set<string>());
    const [customPeriodsByCustomer, setCustomPeriodsByCustomer] = useState<Record<string, { start: string; end: string }>>(() =>
        loadPersistedCustomPeriods(getTodayJSTMonthString())
    );
    const [periodDraftsByCustomer, setPeriodDraftsByCustomer] = useState<Record<string, { start: string; end: string }>>({});
    const [periodEditorOpenCustomer, setPeriodEditorOpenCustomer] = useState<string | null>(null);
    const [showCustomAddCustomerBar, setShowCustomAddCustomerBar] = useState(false);
    const [customAddCustomerName, setCustomAddCustomerName] = useState('');
    const [customAddStart, setCustomAddStart] = useState('');
    const [customAddEnd, setCustomAddEnd] = useState('');

    // 選択した対象期間を月ごとにブラウザ保存し、画面を閉じ直しても維持する（No.124 続き・田中さんUX改善）
    useEffect(() => {
        savePersistedCustomPeriods(targetMonth, customPeriodsByCustomer);
    }, [targetMonth, customPeriodsByCustomer]);
    const [isAdminUnlocked, setIsAdminUnlocked] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const savingLockRef = useRef(false);
    const lastCoverLocalEditRef = useRef<number>(0);
    const latestCoverInputRef = useRef<Record<string, { prev?: number; pay?: number; createdAt?: number }>>({});
    const [coverSyncTick, setCoverSyncTick] = useState(0);
    const [isInvoiceSnapshotBusy, setIsInvoiceSnapshotBusy] = useState(false);
    const [previewSaveError, setPreviewSaveError] = useState<string | null>(null);
    const [isAnalyzingReturn, setIsAnalyzingReturn] = useState(false);
    const [returnAmbiguityResults, setReturnAmbiguityResults] = useState<any[]>([]);
    const [selectedSuggestions, setSelectedSuggestions] = useState<Map<string, any>>(new Map());
    const [showReturnResolutionModal, setShowReturnResolutionModal] = useState(false);

    useEffect(() => {
        const unsubscribe = storage.subscribeToSlips(setSlips);
        return () => { if (unsubscribe && typeof unsubscribe === 'function') (unsubscribe as any)(); };
    }, []);

    // Firestore上のcover伝票が別画面等で更新された場合、開いているプレビューの金額をリアルタイム同期
    useEffect(() => {
        const elapsed = Date.now() - lastCoverLocalEditRef.current;
        if (elapsed < 1500) {
            const timer = setTimeout(() => setCoverSyncTick(t => t + 1), 1550 - elapsed);
            return () => clearTimeout(timer);
        }
        setRawPrintingSlips(prev => {
            if (prev.length === 0) return prev;
            let changed = false;
            const next = prev.map(pSlip => {
                if (pSlip.type !== 'cover' || !pSlip.id || pSlip.id.startsWith('site-cover-') || (pSlip as any)._isImportedSnapshot) return pSlip;
                const live = slips.find(s => s.id === pSlip.id) || slips.find(s => s.type === 'cover' && ((pSlip.customerId && s.customerId === pSlip.customerId) || s.customerName === pSlip.customerName || normalizeForSearch(s.customerName || '') === normalizeForSearch(pSlip.customerName || '')) && s.constructionName === '全現場一括集計' && s.slipNumber === pSlip.slipNumber);
                if (!live) return pSlip;
                const livePrev = live.previousBillingAmount || 0;
                const livePay = live.paymentReceived || 0;
                const liveSales = live.totalAmount ?? pSlip.totalAmount ?? 0;
                const liveTax = live.taxAmount ?? Math.round(liveSales * 0.1);
                const liveCf = livePrev - livePay;
                const liveGrand = liveCf + liveSales + liveTax;
                const liveSites = live.siteSummaries || pSlip.siteSummaries;
                const sitesChanged = JSON.stringify(pSlip.siteSummaries || []) !== JSON.stringify(liveSites || []);
                const liveDate = live.date || pSlip.date;
                if (
                    pSlip.id !== live.id ||
                    (pSlip.previousBillingAmount || 0) !== livePrev ||
                    (pSlip.paymentReceived || 0) !== livePay ||
                    (pSlip.totalAmount || 0) !== liveSales ||
                    (pSlip.taxAmount || 0) !== liveTax ||
                    (pSlip.carriedForwardAmount || 0) !== liveCf ||
                    (pSlip.grandTotal || 0) !== liveGrand ||
                    pSlip.date !== liveDate ||
                    sitesChanged
                ) {
                    changed = true;
                    return {
                        ...pSlip,
                        id: live.id,
                        date: liveDate,
                        totalAmount: liveSales,
                        taxAmount: liveTax,
                        ...(liveSites ? { siteSummaries: liveSites } : {}),
                        previousBillingAmount: livePrev,
                        paymentReceived: livePay,
                        carriedForwardAmount: liveCf,
                        grandTotal: liveGrand
                    };
                }
                return pSlip;
            });
            return changed ? next : prev;
        });
    }, [slips, coverSyncTick]);

    const stashedReturnCartRef = useRef<Map<string, SlipItem[]>>(new Map());

    // 顧客・現場・出庫/返品モードが変わった時は検索候補のチェック状態を必ずクリアし、前の現場や通常出庫でのチェック持ち越しを防ぐ
    useEffect(() => {
        setSelectedSuggestions(prev => (prev.size > 0 ? new Map() : prev));
    }, [customerName, siteName, activeMode]);

    // 通常出庫から返品処理へ切り替えた際、カート内の正の数量をマイナス数量へ揃える
    useEffect(() => {
        if (activeMode === 'return' && cart.some(i => i.quantity > 0)) {
            onUpdateCart(prev => prev.map(i => i.quantity > 0 ? { ...i, quantity: -Math.abs(i.quantity) } : i));
        }
    }, [activeMode, cart, onUpdateCart]);

    useEffect(() => {
        if (activeMode !== 'return') return;

        const normCust = normalizeForSearch(customerName);
        const normSite = siteName.trim() ? normalizeForSearch(formatSiteName(siteName)) : '';
        const currentBucketKey = `${normCust}__${normSite}`;

        // 現在のカート内に別現場・別顧客の履歴行があればその元の現場バケットへ退避する（新規・修正モード共通）
        const matchingRows: SlipItem[] = [];
        const mismatchedByBucket = new Map<string, SlipItem[]>();

        cart.forEach(item => {
            const hCust = (item as any).historyCustomerName;
            const hSite = (item as any).historySiteName;
            if ((hCust && hCust !== normCust) || (hSite && hSite !== normSite)) {
                const bKey = `${hCust || normCust}__${hSite || ''}`;
                if (!mismatchedByBucket.has(bKey)) mismatchedByBucket.set(bKey, []);
                mismatchedByBucket.get(bKey)!.push(item);
            } else {
                matchingRows.push(item);
            }
        });

        if (mismatchedByBucket.size > 0) {
            mismatchedByBucket.forEach((rows, bKey) => {
                stashedReturnCartRef.current.set(bKey, rows);
            });
            const restored = normSite ? (stashedReturnCartRef.current.get(currentBucketKey) || []) : [];
            if (restored.length > 0) {
                stashedReturnCartRef.current.delete(currentBucketKey);
            }
            onUpdateCart([...matchingRows, ...restored]);
            return;
        }

        // 1文字消してすぐ打ち戻した時など、退避していた同じ顧客・現場の行があれば復元する
        if (normCust && normSite && matchingRows.length === 0 && stashedReturnCartRef.current.has(currentBucketKey)) {
            const restored = stashedReturnCartRef.current.get(currentBucketKey)!;
            stashedReturnCartRef.current.delete(currentBucketKey);
            onUpdateCart(restored);
        }
    }, [customerName, siteName, activeMode, cart, onUpdateCart]);

    const { pendingOutbounds, archivedSlips, reslips } = useMemo(() => {
        const pending: Slip[] = []; const archived: Slip[] = []; const res: Slip[] = [];
        slips.forEach((s: Slip) => {
            if (s.type === 'cover') return; // 請求書総括表は現場一覧・売上合計に混ざらないよう除外
            if (s.type === 'reslip') res.push(s);
            else if (s.type === 'outbound') { if (!s.isClosed) pending.push(s); }
            else archived.push(s);
        });
        return { pendingOutbounds: pending, archivedSlips: archived, reslips: res };
    }, [slips]);

    const handleReturnAIAnalysis = async (file: File) => {
        if (!customerName || !siteName) return alert('顧客名と現場名を先に選択してください。');
        
        setIsAnalyzingReturn(true);
        try {
            const context = siteHistoryItems.map(h => ({
                id: h.id + '-' + h.historyMonth + '-' + h.appliedPrice,
                name: h.name,
                model: h.model,
                dimensions: h.dimensions,
                price: h.appliedPrice,
                date: h.historyMonth,
                maxAvailable: h.availableQuantity
            }));

            const result = await (storage as any).parseReturnMemoInFirebase ? await (storage as any).parseReturnMemoInFirebase(file, context) : await parseReturnMemo(file, context);
            if (result && result.matches) {
                setReturnAmbiguityResults(result.matches);
                setShowReturnResolutionModal(true);
            }
        } catch (error) {
            console.error(error);
            alert('AI解析中にエラーが発生しました。');
        } finally {
            setIsAnalyzingReturn(false);
        }
    };

    const findCustomerByName = useCallback((name: string): Customer | undefined => {
        if (!name) return undefined;
        const norm = normalizeForSearch(name);
        const direct = customers.find(c => c.name === name) || customers.find(c => normalizeForSearch(c.name) === norm);
        if (direct) return direct;
        // 顧客名変更前に作った見積を「採用・伝票へ」で変換した際など、旧顧客名から既存伝票の customerId 経由で改名後の顧客レコードを解決する
        const linkedSlip = slips.find(sl => sl.customerId && (sl.customerName === name || normalizeForSearch(sl.customerName || '') === norm));
        if (linkedSlip?.customerId) {
            return customers.find(c => c.id === linkedSlip.customerId);
        }
        return undefined;
    }, [customers, slips]);

    const findCustomerForSlip = useCallback((s: Slip): Customer | undefined => {
        if (s.customerId) {
            const byId = customers.find(c => c.id === s.customerId);
            if (byId) return byId;
        }
        return findCustomerByName(s.customerName);
    }, [customers, findCustomerByName]);

    const isSlipMatchingCustomer = useCallback((s: Slip, targetName: string, targetCustomer?: Customer): boolean => {
        const normTarget = normalizeForSearch(targetName || '');
        // 伝票の customerId が現在の顧客台帳に実在するか確認（顧客を削除して同名で再登録した場合、古い customerId は台帳に無いため名前照合へフォールバックさせる）
        const slipLiveCustomer = s.customerId ? customers.find(c => c.id === s.customerId) : undefined;

        if (slipLiveCustomer) {
            // (1) targetCustomer と ID が一致する場合は一致
            if (targetCustomer?.id && slipLiveCustomer.id === targetCustomer.id) return true;
            // (2) 同名の顧客レコードが複数登録されている場合も、同じ顧客名帯として一括請求書に漏れなく含める
            if (normalizeForSearch(slipLiveCustomer.name) === normTarget) return true;
            // (3) 伝票が台帳上の別名の生きた顧客に紐づいている場合（改名後の顧客に紐づく旧名伝票など）は、未紐付け旧名帯の請求書へ二重混入させない
            return false;
        }

        // 伝票に実在する customerId が無い場合：既存の別伝票から改名先顧客が引ける場合はその顧客と照合
        const resolvedCust = findCustomerForSlip(s);
        if (resolvedCust) {
            if (targetCustomer?.id && resolvedCust.id === targetCustomer.id) return true;
            return normalizeForSearch(resolvedCust.name) === normTarget;
        }

        if (targetCustomer) {
            return normalizeForSearch(s.customerName || '') === normalizeForSearch(targetCustomer.name) || normalizeForSearch(s.customerName || '') === normTarget;
        }
        return s.customerName === targetName || normalizeForSearch(s.customerName || '') === normTarget;
    }, [customers, findCustomerForSlip]);

    const existingSiteNames = useMemo(() => {
        if (!customerName) return [];
        const targetCust = findCustomerByName(customerName);
        const sites = new Set<string>();
        // 実納品実績（仮納品書・納品書で実出庫数>0の明細があるもの）の現場名を取得（現場名空欄の伝票は「一般・共通」として扱う）
        slips.forEach(s => {
            if (
                isSlipMatchingCustomer(s, customerName, targetCust) &&
                (s.type === 'provisional' || s.type === 'delivery') &&
                Array.isArray(s.items) &&
                s.items.some(it => (it.deliveredQuantity !== undefined ? it.deliveredQuantity : (it.quantity || 0)) > 0)
            ) {
                sites.add(formatSiteName(s.constructionName));
            }
        });
        return Array.from(sites).sort();
    }, [customerName, slips, findCustomerByName, isSlipMatchingCustomer]);


    const filteredSiteSuggestions = useMemo(() => {
        if (!siteName.trim()) return existingSiteNames;
        const q = normalizeForSearch(siteName);
        return existingSiteNames.filter(s => normalizeForSearch(s).includes(q));
    }, [siteName, existingSiteNames]);

    const handleApplyAIResults = (confirmedItems: any[]) => {
        const newCartItems = confirmedItems.filter(ci => ci.selectedItem).map(item => {
            const origId = item.selectedItem.originalMaterialId || (String(item.selectedItem.id || '').startsWith('hist__') ? generateId() : String(item.selectedItem.id || generateId()).split('__')[0]);
            return {
                ...item.selectedItem,
                originalMaterialId: origId,
                quantity: -Math.abs(item.quantity),
                deliveredQuantity: 0,
                id: `${origId}__${generateId()}`,
                historyMonth: item.selectedItem.date,
                availableQuantity: item.selectedItem.maxAvailable,
                updatedAt: Date.now()
            };
        });
        onUpdateCart(prev => [...prev, ...newCartItems]);
        setShowReturnResolutionModal(false);
    };

    const filteredSuggestions = useMemo(() => {
        if (!customerName || !showSuggestions) return [];
        return customers.filter((c: Customer) => normalize(c.name).includes(normalize(customerName))).slice(0, 5);
    }, [customerName, showSuggestions, customers]);

    const siteHistoryItems = useMemo(() => {
        if (!customerName || !siteName.trim()) return [];
        
        const historyMap = new Map<string, { 
            name: string; model: string; dims: string; price: number; month: string; 
            totalDelivered: number; totalReturned: number; item: SlipItem; sourceSlipNos: Set<string> 
        }>();

        const normalizedCustomer = normalizeForSearch(customerName);
        const normalizedSiteName = normalizeForSearch(formatSiteName(siteName));
        const targetCust = findCustomerByName(customerName);

        const matchingSlips = slips.filter(s => {
            if (s.id === editingSlipId) return false;
            const isCustMatch = isSlipMatchingCustomer(s, customerName, targetCust);
            const isSiteMatch = normalizeForSearch(formatSiteName(s.constructionName)) === normalizedSiteName;
            return isCustMatch && isSiteMatch;
        });

        const stripSpecialSuffix = (n: string) => (n || '').replace(/\s*※(特値|市内手配)/g, '').trim();

        // 第1パス: 実納品（仮納品書・納品書）を先に集計（updatedAt降順による順序依存を排除）
        matchingSlips.forEach(s => {
            if (s.type === 'provisional' || s.type === 'delivery') {
                const month = s.date.slice(0, 7);
                s.items.forEach(item => {
                    const deliveredQty = item.deliveredQuantity !== undefined ? item.deliveredQuantity : (item.quantity || 0);
                    if (deliveredQty <= 0) return;
                    // 先売上済等で0円納品された行(appliedPrice === 0)も標準売価へ置き換えず0円として保持する
                    const itemPrice = (item.appliedPrice !== undefined && item.appliedPrice !== null) ? item.appliedPrice : (item.sellingPrice || 0);
                    const itemMonth = item.date?.slice(0, 7) || month;
                    const baseName = stripSpecialSuffix(item.name);
                    const key = `${baseName}__${item.model || ''}__${item.dimensions || ''}__${itemPrice}__${itemMonth}`;
                    if (!historyMap.has(key)) {
                        historyMap.set(key, { 
                            name: baseName, model: item.model || '', dims: item.dimensions || '', 
                            price: itemPrice, month: itemMonth, 
                            totalDelivered: 0, totalReturned: 0, item, sourceSlipNos: new Set<string>() 
                        });
                    }
                    const entry = historyMap.get(key)!;
                    entry.totalDelivered += deliveredQty;
                    const sNo = item.sourceSlipNo || s.slipNumber;
                    if (sNo) entry.sourceSlipNos.add(sNo);
                });
            }
        });

        // 第2パス: 返品伝票および仮納品書内のマイナス出庫行を突合
        // 伝票の保存順(updatedAt)や同一伝票内の明細順序によって自由入力行が先に特定月の納品枠を食い潰すのを防ぐため、
        // (2A) 明示的な historyMonth を持つ候補由来行を全伝票横断で先に減算し、(2B) 自由入力行・フォールバック行を後から古い月順に減算する
        const deductFromFallbackCandidates = (baseName: string, model: string, dims: string, itemPrice: number, amount: number, preferredMonth?: string) => {
            let remaining = amount;
            const candidates = Array.from(historyMap.values())
                .filter(e => stripSpecialSuffix(e.name) === baseName && e.model === model && e.dims === dims)
                .sort((a, b) => {
                    if (preferredMonth) {
                        const monthMatchA = a.month === preferredMonth ? 0 : 1;
                        const monthMatchB = b.month === preferredMonth ? 0 : 1;
                        if (monthMatchA !== monthMatchB) return monthMatchA - monthMatchB;
                    }
                    const priceMatchA = a.price === itemPrice ? 0 : 1;
                    const priceMatchB = b.price === itemPrice ? 0 : 1;
                    if (priceMatchA !== priceMatchB) return priceMatchA - priceMatchB;
                    return a.month.localeCompare(b.month);
                });
            for (const cand of candidates) {
                const avail = cand.totalDelivered - cand.totalReturned;
                if (avail > 0) {
                    const deduct = Math.min(avail, remaining);
                    cand.totalReturned += deduct;
                    remaining -= deduct;
                    if (remaining <= 0) break;
                }
            }
            if (remaining > 0 && candidates.length > 0) {
                candidates[0].totalReturned += remaining;
            }
        };

        const explicitMonthReturns: { baseName: string; model: string; dims: string; itemPrice: number; targetMonth: string; retQty: number }[] = [];
        const fallbackReturns: { baseName: string; model: string; dims: string; itemPrice: number; targetMonth: string; retQty: number }[] = [];

        matchingSlips.forEach(s => {
            if (s.type === 'return' || s.type === 'provisional' || s.type === 'delivery') {
                const month = s.date.slice(0, 7);
                s.items.forEach(item => {
                    let retQty = 0;
                    if (s.type === 'return') {
                        retQty = Math.abs(item.quantity);
                    } else {
                        const dQty = item.deliveredQuantity !== undefined ? item.deliveredQuantity : (item.quantity || 0);
                        if (dQty < 0) retQty = Math.abs(dQty);
                    }
                    if (retQty <= 0) return;
                    const itemPrice = (item.appliedPrice !== undefined && item.appliedPrice !== null) ? item.appliedPrice : (item.sellingPrice || 0);
                    const baseName = stripSpecialSuffix(item.name);
                    const model = item.model || '';
                    const dims = item.dimensions || '';
                    const explicitMonth = (item as any).historyMonth;
                    if (explicitMonth) {
                        explicitMonthReturns.push({ baseName, model, dims, itemPrice, targetMonth: explicitMonth, retQty });
                    } else {
                        fallbackReturns.push({ baseName, model, dims, itemPrice, targetMonth: item.date?.slice(0, 7) || month, retQty });
                    }
                });
            }
        });

        // (2A) historyMonth 明示行を先に引当（対象月の残を超える分があれば他月の残へ溢れさせる）
        explicitMonthReturns.forEach(r => {
            const key = `${r.baseName}__${r.model}__${r.dims}__${r.itemPrice}__${r.targetMonth}`;
            const exactBucket = historyMap.get(key);
            if (exactBucket) {
                const avail = Math.max(0, exactBucket.totalDelivered - exactBucket.totalReturned);
                const deduct = Math.min(avail, r.retQty);
                exactBucket.totalReturned += deduct;
                const overflow = r.retQty - deduct;
                if (overflow > 0) {
                    deductFromFallbackCandidates(r.baseName, r.model, r.dims, r.itemPrice, overflow, r.targetMonth);
                }
            } else {
                deductFromFallbackCandidates(r.baseName, r.model, r.dims, r.itemPrice, r.retQty, r.targetMonth);
            }
        });

        // (2B) 自由入力行・historyMonth無し行を後から古い納品月順に引当
        fallbackReturns.forEach(r => {
            deductFromFallbackCandidates(r.baseName, r.model, r.dims, r.itemPrice, r.retQty);
        });

        return Array.from(historyMap.values())
            .map((entry) => {
                const historyKey = `hist__${normalizedSiteName}__${entry.name}__${entry.model}__${entry.dims}__${entry.price}__${entry.month}`;
                const origId = (entry.item as any).originalMaterialId || (entry.item.id && entry.item.id !== 'hist' && !entry.item.id.startsWith('hist__') ? entry.item.id.split('__')[0] : undefined);
                return {
                    ...entry.item,
                    id: historyKey,
                    originalMaterialId: origId,
                    historyKey,
                    availableQuantity: entry.totalDelivered - entry.totalReturned,
                    totalDelivered: entry.totalDelivered,
                    totalReturned: entry.totalReturned,
                    historyMonth: entry.month,
                    historySiteName: normalizedSiteName,
                    historyCustomerName: normalizedCustomer,
                    rawSiteName: siteName.trim(),
                    rawCustomerName: customerName.trim(),
                    sourceSlipNos: Array.from(entry.sourceSlipNos),
                    appliedPrice: entry.price
                };
            })
            .filter(i => i.availableQuantity > 0);
    }, [customerName, siteName, slips, editingSlipId]);

    // No.122: カート行と保存済み納品枠(siteHistoryItems)の突合ロジックを UI 表示・追加ガード・保存前チェックで完全統一
    const matchReturnHistoryBucket = useCallback((item: SlipItem, buckets: typeof siteHistoryItems) => {
        const stripSpecial = (n: string) => (n || '').replace(/\s*※(特値|市内手配)/g, '').trim();
        const baseName = stripSpecial(item.name);
        const model = item.model || '';
        const dims = item.dimensions || '';
        const rawHistKey = typeof (item as any).historyKey === 'string'
            ? (item as any).historyKey.replace(/__\d+$/, '')
            : '';
        const itemPrice = item.appliedPrice ?? 0;
        const explicitMonth = (item as any).historyMonth;

        if (explicitMonth) {
            return (
                buckets.find(h =>
                    (rawHistKey && h.historyKey === rawHistKey) ||
                    (stripSpecial(h.name) === baseName && (h.model || '') === model && (h.dimensions || '') === dims && h.appliedPrice === itemPrice && h.historyMonth === explicitMonth)
                ) ||
                buckets.find(h =>
                    stripSpecial(h.name) === baseName && (h.model || '') === model && (h.dimensions || '') === dims && h.historyMonth === explicitMonth
                )
            );
        }
        return (
            buckets.find(h =>
                (rawHistKey && h.historyKey === rawHistKey) ||
                (stripSpecial(h.name) === baseName && (h.model || '') === model && (h.dimensions || '') === dims && h.appliedPrice === itemPrice)
            ) ||
            buckets.find(h =>
                stripSpecial(h.name) === baseName && (h.model || '') === model && (h.dimensions || '') === dims
            )
        );
    }, []);

    const returnCartUsageByHistoryKey = useMemo(() => {
        const map = new Map<string, { rowCount: number; qty: number }>();
        if (activeMode !== 'return') return map;
        cart.forEach(item => {
            const matched = matchReturnHistoryBucket(item, siteHistoryItems);
            const rawHistKey = typeof (item as any).historyKey === 'string'
                ? (item as any).historyKey.replace(/__\d+$/, '')
                : '';
            const key = matched?.historyKey || rawHistKey;
            if (!key) return;
            const prev = map.get(key) || { rowCount: 0, qty: 0 };
            prev.rowCount += 1;
            prev.qty += Math.abs(item.quantity || 0);
            map.set(key, prev);
        });
        return map;
    }, [activeMode, cart, siteHistoryItems, matchReturnHistoryBucket]);

    const getReturnBucketLiveInfo = useCallback((item: any) => {
        if (activeMode !== 'return' || !item?.historyKey) {
            return { inCartCount: 0, inCartQty: 0, remaining: item?.availableQuantity ?? 0, isExhausted: false };
        }
        const liveBucket = siteHistoryItems.find(h => h.historyKey === item.historyKey);
        const baseAvail = liveBucket ? liveBucket.availableQuantity : (typeof item.availableQuantity === 'number' ? item.availableQuantity : 0);
        const usage = returnCartUsageByHistoryKey.get(item.historyKey) || { rowCount: 0, qty: 0 };
        const remaining = baseAvail - usage.qty;
        return {
            inCartCount: usage.rowCount,
            inCartQty: usage.qty,
            remaining,
            isExhausted: remaining <= 0
        };
    }, [activeMode, siteHistoryItems, returnCartUsageByHistoryKey]);

    useEffect(() => {
        if (activeMode !== 'return' || selectedSuggestions.size === 0) return;
        let changed = false;
        const next = new Map(selectedSuggestions);
        next.forEach((item, key) => {
            if (item?.historyKey && getReturnBucketLiveInfo(item).isExhausted) {
                next.delete(key);
                changed = true;
            }
        });
        if (changed) setSelectedSuggestions(next);
    }, [activeMode, selectedSuggestions, getReturnBucketLiveInfo]);

    const getSuggestionKey = (i: any) => {
        return i.suggestionKey || i.historyKey || i.id;
    };

    const allMatchingSuggestions = useMemo(() => {
        if (activeMode === 'return') {
            const baseItems = siteHistoryItems;
            if (!itemSearchQuery.trim()) return baseItems;
            return filterAndSortItems(baseItems, itemSearchQuery);
        }
        if (!itemSearchQuery.trim()) return [];
        return filterAndSortItems(masterItems, itemSearchQuery);
    }, [itemSearchQuery, masterItems, activeMode, siteHistoryItems]);

    const { itemSuggestions, totalMatchingCount } = useMemo(() => {
        const sliced = allMatchingSuggestions.slice(0, suggestionLimit).map((it) => ({
            ...it,
            // No.16: 並び位置(idx)をキーに含めないことで、検索語変更や「さらに100件表示」後も同一資材のチェック状態がズレず二重追加を防ぎ、かつボタン押下時の再ソートをゼロにする
            suggestionKey: activeMode === 'return' ? (it.historyKey || `sug__${it.id}`) : `sug__${it.id}`
        }));
        return { itemSuggestions: sliced, totalMatchingCount: allMatchingSuggestions.length };
    }, [allMatchingSuggestions, suggestionLimit, activeMode]);

    const handleAddFromMaster = (item: any) => {
        if (activeMode === 'return' && item?.historyKey && getReturnBucketLiveInfo(item).isExhausted) {
            return;
        }
        const price = activeMode === 'return'
            ? (item.historyMonth ? (item.appliedPrice ?? item.sellingPrice ?? 0) : getAppliedPrice(item, customerName, siteName, pricingRules))
            : getAppliedPrice(item, customerName, siteName, pricingRules);
        if (activeMode === 'sales' && (price ?? 0) <= 0 && !(item.name || '').includes('【調整品目】')) {
            const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
            const ok = window.confirm(
                `⚠️ 売値が未設定（¥0）の資材です。\n\n` +
                `品名: ${item.name}${spec ? ` (${spec})` : ''}\n` +
                `※ このまま追加すると単価 ¥0 になります。カートへ追加して単価を手入力しますか？`
            );
            if (!ok) return;
        }
        const itemToAdd = activeMode === 'return' 
            ? { ...item, quantity: 0, deliveredQuantity: 0, appliedPrice: price }
            : { ...item, quantity: 0, appliedPrice: price, deliveredQuantity: 0 };
        
        const baseItemId = item.originalMaterialId || (item.id && !String(item.id).startsWith('hist__') ? String(item.id).split('__')[0] : (masterItems.find(m => m.name === item.name && (m.model || '') === (item.model || '') && (m.dimensions || '') === (item.dimensions || ''))?.id || generateId()));
        onUpdateCart(prev => [...prev, { ...itemToAdd, _isNewRow: true, originalMaterialId: baseItemId, id: `${baseItemId}__${generateId()}` } as any]);
        setItemSearchQuery(''); setShowItemSuggestions(false);
        setSelectedSuggestions(new Map());
    };

    const handleToggleSuggestion = (item: any) => {
        const key = getSuggestionKey(item);
        const next = new Map(selectedSuggestions);
        if (next.has(key)) {
            next.delete(key);
        } else {
            if (activeMode === 'return' && item?.historyKey && getReturnBucketLiveInfo(item).isExhausted) {
                return;
            }
            next.set(key, item);
        }
        setSelectedSuggestions(next);
    };

    const handleBulkAdd = () => {
        if (selectedSuggestions.size === 0) return;
        const candidateValues = Array.from(selectedSuggestions.values()).filter((item: any) => {
            if (activeMode === 'return' && item?.historyKey && getReturnBucketLiveInfo(item).isExhausted) {
                return false;
            }
            return true;
        });
        if (candidateValues.length === 0) {
            setSelectedSuggestions(new Map());
            return;
        }
        const itemsToAdd = candidateValues.map((item: any) => {
            const price = activeMode === 'return'
                ? (item.historyMonth ? (item.appliedPrice ?? item.sellingPrice ?? 0) : getAppliedPrice(item, customerName, siteName, pricingRules))
                : getAppliedPrice(item, customerName, siteName, pricingRules);
            return activeMode === 'return'
                ? { ...item, quantity: 0, deliveredQuantity: 0, appliedPrice: price }
                : { ...item, quantity: 0, appliedPrice: price, deliveredQuantity: 0 };
        });
        if (activeMode === 'sales') {
            const zeroItems = itemsToAdd.filter(it => (it.appliedPrice ?? 0) <= 0 && !(it.name || '').includes('【調整品目】'));
            if (zeroItems.length > 0) {
                const detail = zeroItems.slice(0, 15).map(it => `・${it.name}${it.model ? ` (${it.model})` : ''}`).join('\n') + (zeroItems.length > 15 ? `\n…他 ${zeroItems.length - 15} 件` : '');
                const ok = window.confirm(
                    `⚠️ 売値が未設定（¥0）の資材が ${zeroItems.length} 件含まれています。\n\n${detail}\n\n` +
                    `このままカートへ追加して単価を手入力しますか？`
                );
                if (!ok) return;
            }
        }
        onUpdateCart(prev => [...prev, ...itemsToAdd.map(it => {
            const baseItemId = it.originalMaterialId || (it.id && !String(it.id).startsWith('hist__') ? String(it.id).split('__')[0] : (masterItems.find(m => m.name === it.name && (m.model || '') === (it.model || '') && (m.dimensions || '') === (it.dimensions || ''))?.id || generateId()));
            return { ...it, _isNewRow: true, originalMaterialId: baseItemId, id: `${baseItemId}__${generateId()}` } as any;
        })]);
        setItemSearchQuery(''); setShowItemSuggestions(false);
        setSelectedSuggestions(new Map());
    };

    type RecalcRow = {
        cartIndex: number;
        itemId: string;
        name: string;
        model: string;
        dimensions: string;
        oldPrice: number;
        newPrice: number;
        isLocked: boolean;
        isZeroMaster: boolean;
        selected: boolean;
    };
    type RecalcReason = 'manual' | 'customer_change' | 'site_change' | 'open_check' | 'return_to_sales' | 'save_check';

    const makeRecalcScopeKey = (cust: string, site: string) =>
        `${normalizeForSearch((cust || '').trim())}__${normalizeForSearch((site || '').trim())}`;
    const makeMaintainedRowKey = (cust: string, itemId: string) =>
        `${normalizeForSearch((cust || '').trim())}__${itemId}`;
    const makeMaintainedPairKey = (oldPrice: number, newPrice: number) =>
        `${oldPrice}__${newPrice}`;

    const lastCheckedScopeRef = useRef<string>(makeRecalcScopeKey(defaultCustomer || '', defaultSite || ''));
    const maintainedScopeRef = useRef<Map<string, Set<string>>>(new Map());
    const justPickedCustomerRef = useRef<boolean>(false);
    const justPickedSiteRef = useRef<boolean>(false);
    const pendingSaveClickRef = useRef<boolean>(false);
    const hasCheckedInitialCartRef = useRef<boolean>(false);
    const prevActiveModeRef = useRef<'sales' | 'return'>(activeMode);
    const isRecalcModalOpenRef = useRef<boolean>(false);
    const recalcFrameRef = useRef<HTMLDivElement | null>(null);

    const [recalcModal, setRecalcModalState] = useState<{
        reason: RecalcReason;
        targetCustomer: string;
        targetSite: string;
        rows: RecalcRow[];
    } | null>(null);

    const setRecalcModal = useCallback((
        next:
            | { reason: RecalcReason; targetCustomer: string; targetSite: string; rows: RecalcRow[] }
            | null
            | ((prev: { reason: RecalcReason; targetCustomer: string; targetSite: string; rows: RecalcRow[] } | null) => { reason: RecalcReason; targetCustomer: string; targetSite: string; rows: RecalcRow[] } | null)
    ) => {
        if (typeof next === 'function') {
            setRecalcModalState(prev => {
                const resolved = next(prev);
                isRecalcModalOpenRef.current = Boolean(resolved);
                return resolved;
            });
        } else {
            isRecalcModalOpenRef.current = Boolean(next);
            if (next && document.activeElement instanceof HTMLElement && !recalcFrameRef.current?.contains(document.activeElement)) {
                document.activeElement.blur();
            }
            setRecalcModalState(next);
        }
    }, []);

    const isRecalcOpen = recalcModal !== null;
    useEffect(() => {
        if (!isRecalcOpen) return;
        recalcFrameRef.current?.focus();
        const t = window.setTimeout(() => {
            const f = recalcFrameRef.current;
            if (f && !f.contains(document.activeElement)) f.focus();
        }, 0);
        return () => window.clearTimeout(t);
    }, [isRecalcOpen]);

    useEffect(() => {
        if (cart.length === 0) {
            maintainedScopeRef.current.clear();
        }
    }, [cart.length]);

    const buildRecalcRows = useCallback((targetCust: string, targetSiteVal: string): RecalcRow[] => {
        if (cart.length === 0 || activeMode !== 'sales' || editingSlipId) return [];
        const rows: RecalcRow[] = [];
        cart.forEach((item, idx) => {
            // 返品履歴由来の行・欠品分再作成中（reslipToDeleteId が有効な間）の欠品由来行は再計算対象に入れない
            if ((item as any).historyMonth || (reslipToDeleteId && (item as any)._isReslipRow)) return;
            const realId = (item as any).originalMaterialId || (item.id.includes('__') ? item.id.split('__')[0] : item.id);
            const master = masterItems.find(mi => mi.id === realId);
            if (!master) return;
            const newPrice = getAppliedPrice(master, targetCust, targetSiteVal, pricingRules);
            const oldPrice = item.appliedPrice ?? 0;
            if (newPrice !== oldPrice) {
                const isLocked = Boolean((item as any)._priceLocked);
                const isZeroMaster = newPrice === 0 && oldPrice > 0;
                rows.push({
                    cartIndex: idx,
                    itemId: item.id,
                    name: item.name,
                    model: item.model || '',
                    dimensions: item.dimensions || '',
                    oldPrice,
                    newPrice,
                    isLocked,
                    isZeroMaster,
                    // 手動・自動ともに見積/手打ち行と標準売価0円になる行は初期チェックなし
                    selected: !isLocked && !isZeroMaster
                });
            }
        });
        return rows;
    }, [cart, activeMode, editingSlipId, masterItems, pricingRules, reslipToDeleteId]);

    const isRowMaintained = useCallback((targetCust: string, itemId: string, oldPrice: number, newPrice: number): boolean => {
        const pairs = maintainedScopeRef.current.get(makeMaintainedRowKey(targetCust, itemId));
        return Boolean(pairs && pairs.has(makeMaintainedPairKey(oldPrice, newPrice)));
    }, []);

    const markRowsMaintained = useCallback((targetCust: string, rows: RecalcRow[]) => {
        rows.forEach(r => {
            const key = makeMaintainedRowKey(targetCust, r.itemId);
            const existing = maintainedScopeRef.current.get(key) || new Set<string>();
            existing.add(makeMaintainedPairKey(r.oldPrice, r.newPrice));
            maintainedScopeRef.current.set(key, existing);
        });
    }, []);

    const getUnverifiedUnlockedRows = useCallback((targetCust: string, targetSiteVal: string): RecalcRow[] | null => {
        const rows = buildRecalcRows(targetCust, targetSiteVal);
        if (rows.length === 0) return null;
        const hasUnverifiedUnlocked = rows.some(r => !r.isLocked && !isRowMaintained(targetCust, r.itemId, r.oldPrice, r.newPrice));
        if (!hasUnverifiedUnlocked) return null;
        return rows.map(r => ({
            ...r,
            selected: r.selected && !isRowMaintained(targetCust, r.itemId, r.oldPrice, r.newPrice)
        }));
    }, [buildRecalcRows, isRowMaintained]);

    const openRecalcModal = useCallback((targetCust: string, targetSiteVal: string, reason: RecalcReason) => {
        if (isRecalcModalOpenRef.current) return;
        if (cart.length === 0 || activeMode !== 'sales' || editingSlipId) return;
        const rows = buildRecalcRows(targetCust, targetSiteVal);
        if (rows.length === 0) {
            if (reason === 'manual') {
                alert('現在の顧客・現場の単価ルールで変更される明細はありません。');
            }
            return;
        }
        setRecalcModal({
            reason,
            targetCustomer: targetCust,
            targetSite: targetSiteVal,
            rows
        });
    }, [cart.length, activeMode, editingSlipId, buildRecalcRows, setRecalcModal]);

    const handleRecalculateCartPrices = useCallback(() => {
        openRecalcModal(customerName, siteName, 'manual');
    }, [openRecalcModal, customerName, siteName]);

    const handleDismissRecalcModal = useCallback(() => {
        if (recalcModal) {
            markRowsMaintained(recalcModal.targetCustomer, recalcModal.rows);
        }
        setRecalcModal(null);
    }, [recalcModal, markRowsMaintained, setRecalcModal]);

    const handleApplyRecalcModal = useCallback(() => {
        if (!recalcModal) return;
        const selectedRowMap = new Map<string, RecalcRow>();
        const unselectedRows: RecalcRow[] = [];
        recalcModal.rows.forEach(r => {
            if (r.selected) {
                selectedRowMap.set(r.itemId, r);
                maintainedScopeRef.current.delete(makeMaintainedRowKey(recalcModal.targetCustomer, r.itemId));
            } else {
                unselectedRows.push(r);
            }
        });
        if (selectedRowMap.size > 0) {
            onUpdateCart(prev => prev.map(item => {
                const targetRow = selectedRowMap.get(item.id);
                if (!targetRow) return item;
                // 窓を開いた後に手動編集で単価が変わった・または新しくロックが付いた行は上書きしない
                const currentPrice = item.appliedPrice ?? 0;
                const currentlyLocked = Boolean((item as any)._priceLocked);
                if (currentPrice !== targetRow.oldPrice) return item;
                if (currentlyLocked && !targetRow.isLocked) return item;
                return { ...item, appliedPrice: targetRow.newPrice, _priceLocked: false } as any;
            }));
        }
        if (unselectedRows.length > 0) {
            markRowsMaintained(recalcModal.targetCustomer, unselectedRows);
        }
        setRecalcModal(null);
    }, [recalcModal, onUpdateCart, markRowsMaintained, setRecalcModal]);

    const promptRecalcIfScopeChanged = useCallback((nextCustomer: string, nextSite: string, reason: 'customer_change' | 'site_change' | 'save_check') => {
        // 確認窓が開いている間は作り直さず、lastCheckedScopeRef も進めない（閉じた後に保存前チェック等が拾う）
        if (isRecalcModalOpenRef.current) return;
        const trimmedCust = nextCustomer.trim();
        const trimmedSite = nextSite.trim();
        const nextKey = makeRecalcScopeKey(trimmedCust, trimmedSite);
        if (nextKey === lastCheckedScopeRef.current) return;
        lastCheckedScopeRef.current = nextKey;
        if (activeMode === 'sales' && !editingSlipId && cart.length > 0 && trimmedCust) {
            // 見積・手打ち（ロック済み）や維持済みの行だけが異なる場合は自動で窓を出さない（手動の「単価を再計算」からはいつでも確認可）
            const unverified = getUnverifiedUnlockedRows(trimmedCust, trimmedSite);
            if (unverified && unverified.length > 0) {
                setRecalcModal({
                    reason,
                    targetCustomer: trimmedCust,
                    targetSite: trimmedSite,
                    rows: unverified
                });
            }
        }
    }, [activeMode, editingSlipId, cart.length, getUnverifiedUnlockedRows, setRecalcModal]);

    // 開いた時点で別顧客・別現場の未確認単価が残っている場合（資材管理側で顧客を替えて追加したケース等）に確認窓を出す
    useEffect(() => {
        if (hasCheckedInitialCartRef.current) return;
        if (masterItems.length === 0) return;
        hasCheckedInitialCartRef.current = true;
        if (activeTab === 'create' && activeMode === 'sales' && !editingSlipId && cart.length > 0 && customerName.trim()) {
            const unverified = getUnverifiedUnlockedRows(customerName, siteName);
            if (unverified && unverified.length > 0) {
                lastCheckedScopeRef.current = makeRecalcScopeKey(customerName, siteName);
                setRecalcModal({
                    reason: 'open_check',
                    targetCustomer: customerName.trim(),
                    targetSite: siteName.trim(),
                    rows: unverified
                });
            }
        }
    }, [masterItems.length, activeTab, activeMode, editingSlipId, cart.length, customerName, siteName, getUnverifiedUnlockedRows, setRecalcModal]);

    // 返品処理で顧客・現場を変更してから通常出庫へ戻した場合も単価差を確認する
    useEffect(() => {
        const prevMode = prevActiveModeRef.current;
        prevActiveModeRef.current = activeMode;
        if (isRecalcModalOpenRef.current) return;
        if (prevMode === 'return' && activeMode === 'sales' && !editingSlipId && cart.length > 0 && customerName.trim()) {
            lastCheckedScopeRef.current = makeRecalcScopeKey(customerName, siteName);
            const unverified = getUnverifiedUnlockedRows(customerName, siteName);
            if (unverified && unverified.length > 0) {
                setRecalcModal({
                    reason: 'return_to_sales',
                    targetCustomer: customerName.trim(),
                    targetSite: siteName.trim(),
                    rows: unverified
                });
            }
        }
    }, [activeMode, editingSlipId, cart.length, customerName, siteName, getUnverifiedUnlockedRows, setRecalcModal]);

    const handleManualAdd = useCallback(() => {
        const newItem: SlipItem = {
            id: generateId(),
            category: '消耗品・雑材',
            name: '',
            manufacturer: '',
            model: '',
            dimensions: '',
            quantity: 0,
            unit: '個',
            location: '',
            listPrice: 0,
            sellingPrice: 0,
            costPrice: 0,
            appliedPrice: 0,
            deliveredQuantity: 0,
            updatedAt: Date.now(),
            _isNewRow: true
        } as any;
        onUpdateCart(prev => [...prev, newItem]);
    }, [onUpdateCart]);

    const handleDeleteFromCart = useCallback((index: number) => {
        onUpdateCart(prev => prev.filter((_, i) => i !== index));
    }, [onUpdateCart]);

    const handlePreviewSourceSlips = useCallback((slipNos: string[]) => {
        if (!slipNos || slipNos.length === 0) return;
        const targetSlips = slips.filter(s =>
            (s.type === 'provisional' || s.type === 'delivery') &&
            s.slipNumber &&
            slipNos.includes(s.slipNumber)
        );
        if (targetSlips.length === 0) {
            alert(`対象の納品伝票 (${slipNos.join(', ')}) が見つかりませんでした。`);
            return;
        }
        setForceDisplayPrice(false);
        setPrintingSlips(targetSlips.flatMap(s => splitSlipIntoPages(s)));
    }, [slips]);

    const handleDragEnd = useCallback((result: DropResult) => {
        if (!result.destination) return;

        const items = Array.from(cart);
        const [reorderedItem] = items.splice(result.source.index, 1);
        items.splice(result.destination.index, 0, reorderedItem);

        onUpdateCart(items);
    }, [cart, onUpdateCart]);

    const handleRegisterToMaster = useCallback(async (item: SlipItem) => {
        if (!item.name) return alert('品名を入力してください');
        if (window.confirm(`${item.name} (${item.model}) を資材マスターに登録しますか？`)) {
            const materialData: Omit<MaterialItem, 'id' | 'updatedAt'> = {
                name: item.name,
                model: item.model || '',
                dimensions: item.dimensions || '',
                manufacturer: item.manufacturer || '',
                category: item.category || '消耗品・雑材',
                unit: item.unit || '個',
                costPrice: item.costPrice || 0,
                listPrice: item.listPrice || 0,
                sellingPrice: item.sellingPrice || item.appliedPrice || 0,
                quantity: 0,
                location: '',
                notes: '伝票から自動登録'
            };
            try {
                const newMatId = await storage.addMaterial(materialData);
                alert('資材マスターに登録しました。');
                onUpdateCart(prev => prev.map(i => i.id === item.id ? { ...i, originalMaterialId: newMatId, id: `${newMatId}__${generateId()}` } : i));
            } catch (e: any) {
                if (e?.message === 'DUPLICATE_MATERIAL') {
                    alert('この資材（分類・品名・型式・寸法）は既に資材マスターに登録されています。');
                } else {
                    alert('資材マスターへの登録に失敗しました。');
                }
            }
        }
    }, [onUpdateCart]);

    const handleSave = async () => {
        if (isSaving || savingLockRef.current) return;
        if (recalcModal || isRecalcModalOpenRef.current) {
            setRecalcModal(prev => prev ? { ...prev, reason: 'save_check' } : prev);
            return;
        }
        if (!customerName || cart.length === 0 || !receivingPerson.trim()) {
            return alert("必須項目（顧客、受付担当）を入力してください。");
        }
        if (activeMode === 'return' && !siteName.trim()) {
            return alert("返品処理では現場名を必ず選択・入力してください。");
        }

        // No.116: 新規出庫保存時に、未確認かつロック無しの明細単価が現在の顧客・現場の単価と異なる場合は保存を止めて確認窓を出す
        if (activeMode === 'sales' && !editingSlipId) {
            const unverifiedRows = getUnverifiedUnlockedRows(customerName, siteName);
            if (unverifiedRows && unverifiedRows.length > 0) {
                lastCheckedScopeRef.current = makeRecalcScopeKey(customerName, siteName);
                setRecalcModal({
                    reason: 'save_check',
                    targetCustomer: customerName.trim(),
                    targetSite: siteName.trim(),
                    rows: unverifiedRows
                });
                return;
            }
        }

        // F-10 / No.12: 仕入値（原価）無しの行がある場合は請求を行えないガード
        const missingCostItems = cart.filter(i => (i.costPrice == null || i.costPrice <= 0) && !i.name.includes('【調整品目】'));
        if (missingCostItems.length > 0 && (activeMode as string) === 'invoice') {
            const names = missingCostItems.map(i => i.name || '名称未設定').join(', ');
            return alert(`⚠️ 請求発行ガード（No.12）: 以下の明細に仕入値（原価）が設定されていません。仕入値を入力してください。\n対象: ${names}`);
        }

        // No.32: 売値ゼロ/空の資材が警告なく ¥0 で保存・請求へ進むのを防ぐ
        if (activeMode === 'sales') {
            const zeroPriceRows = cart.filter(i => (i.appliedPrice ?? 0) <= 0 && !(i.name || '').includes('【調整品目】'));
            if (zeroPriceRows.length > 0) {
                const detail = zeroPriceRows.slice(0, 15).map(i => {
                    const spec = [i.model, i.dimensions].filter(Boolean).join(' ');
                    return `・${i.name || '(名称未設定)'}${spec ? ` (${spec})` : ''} — 数量: ${i.quantity} / 単価: ¥${(i.appliedPrice ?? 0).toLocaleString()}`;
                }).join('\n') + (zeroPriceRows.length > 15 ? `\n…他 ${zeroPriceRows.length - 15} 件` : '');
                const ok = window.confirm(
                    `⚠️ 単価が 0円以下 の明細が ${zeroPriceRows.length} 件含まれています（タダ渡し防止）。\n\n` +
                    `${detail}\n\n` +
                    `単価を入力し直す場合は「キャンセル」を押してください。\n無償・先売上済などで本当に ¥0 のまま保存してよろしいですか？`
                );
                if (!ok) return;
            }
            // No.44: 原価割れ（売価 < 仕入値）の明細が含まれる場合に保存前確認を出す
            const reverseMarginRows = cart.filter(i => (i.costPrice || 0) > 0 && (i.appliedPrice ?? 0) > 0 && (i.appliedPrice ?? 0) < (i.costPrice || 0) && !(i.name || '').includes('【調整品目】'));
            if (reverseMarginRows.length > 0) {
                const detail = reverseMarginRows.slice(0, 15).map(i => {
                    const spec = [i.model, i.dimensions].filter(Boolean).join(' ');
                    const loss = (i.costPrice || 0) - (i.appliedPrice ?? 0);
                    return `・${i.name || '(名称未設定)'}${spec ? ` (${spec})` : ''} — 仕入: ¥${(i.costPrice || 0).toLocaleString()} ＞ 売価: ¥${(i.appliedPrice ?? 0).toLocaleString()}（赤字 ¥${loss.toLocaleString()}）`;
                }).join('\n') + (reverseMarginRows.length > 15 ? `\n…他 ${reverseMarginRows.length - 15} 件` : '');
                const ok = window.confirm(
                    `⚠️ 原価割れ（逆ザヤ）の明細が ${reverseMarginRows.length} 件含まれています。\n\n` +
                    `${detail}\n\n` +
                    `単価を修正する場合は「キャンセル」を押してください。\n特値・値引き等でこのまま保存してよろしいですか？`
                );
                if (!ok) return;
            }
        }
        savingLockRef.current = true;
        setIsSaving(true);
        try {
            const targetSlip = editingSlipId ? slips.find(sl => sl.id === editingSlipId) : null;
            const prevSlipDate = targetSlip?.date;
            const prevOrderDate = targetSlip?.orderDate;
            const isProvEdit = editingSlipId && archivedSlips.find(s => s.id === editingSlipId)?.type === 'provisional';

            if (activeMode === 'return') {
                const normCust = normalizeForSearch(customerName);
                const normSite = normalizeForSearch(formatSiteName(siteName));
                const wrongSiteItem = cart.find(i => {
                    const hCust = (i as any).historyCustomerName;
                    const hSite = (i as any).historySiteName;
                    return (hCust && hCust !== normCust) || (hSite && hSite !== normSite);
                });
                if (wrongSiteItem) {
                    setIsSaving(false);
                    savingLockRef.current = false;
                    return alert('別の現場または顧客の納品履歴から追加された明細が含まれています。現在の現場の納品履歴から選び直してください。');
                }
            }

            const processedItems = cart.map((i: SlipItem) => {
                const qty = activeMode === 'return' ? -Math.abs(Number(i.quantity) || 0) : i.quantity;
                const rawPrefix = i.id.includes('__') ? i.id.split('__')[0] : i.id;
                const realId = (i as any).originalMaterialId || (rawPrefix !== 'hist' ? rawPrefix : (masterItems.find(m => m.name === i.name && (m.model || '') === (i.model || '') && (m.dimensions || '') === (i.dimensions || ''))?.id || generateId()));
                // 仮納品書の修正時、元のdeliveredQuantityを保持する（未設定時はqtyを使用）
                const finalDeliveredQty = isProvEdit ? (i.deliveredQuantity ?? qty) : qty;
                
                // 納品日: 返品モードや新規作成時は slipDate。修正時は前回の伝票日付と同じだった明細は新しい slipDate に追従し、個別変更された納品日は保持
                let finalItemDate = slipDate;
                if (activeMode === 'return') {
                    finalItemDate = slipDate;
                } else if (editingSlipId) {
                    finalItemDate = (i.date && prevSlipDate && i.date !== prevSlipDate) ? i.date : slipDate;
                } else {
                    finalItemDate = slipDate;
                }

                const finalOrderDate = editingSlipId
                    ? ((i.orderDate && prevOrderDate && i.orderDate !== prevOrderDate) ? i.orderDate : orderDate)
                    : orderDate;

                const { _isNewRow, _deliveredManual, _priceLocked, _isReslipRow, ...cleanItem } = i as any;
                return { ...cleanItem, id: realId, quantity: qty, deliveredQuantity: finalDeliveredQty, date: finalItemDate, orderDate: finalOrderDate };
            });

            if (activeMode === 'return') {
                const stripSpecial = (n: string) => (n || '').replace(/\s*※(特値|市内手配)/g, '').trim();
                const returnTotalsByKey = new Map<string, { name: string; totalQty: number; avail?: number }>();
                const returnTotalsBySpec = new Map<string, { name: string; totalQty: number; totalAvail: number; hasMatch: boolean }>();

                processedItems.forEach(i => {
                    const baseName = stripSpecial(i.name);
                    const model = i.model || '';
                    const dims = i.dimensions || '';
                    const specKey = `${baseName}__${model}__${dims}`;
                    const rawHistKey = typeof (i as any).historyKey === 'string' ? (i as any).historyKey.replace(/__\d+$/, '') : '';
                    const itemPrice = i.appliedPrice ?? 0;
                    const explicitMonth = (i as any).historyMonth;

                    // 同一資材(品名・型式・寸法)の全月合計の残数を集計（候補行＋自由入力行の組み合わせで全体残を超えるケースも検出）
                    const allSpecBuckets = siteHistoryItems.filter(h =>
                        stripSpecial(h.name) === baseName && (h.model || '') === model && (h.dimensions || '') === dims
                    );
                    const totalSpecAvail = allSpecBuckets.reduce((sum, h) => sum + (h.availableQuantity || 0), 0);
                    const prevSpec = returnTotalsBySpec.get(specKey);
                    if (prevSpec) {
                        prevSpec.totalQty += Math.abs(i.quantity);
                    } else {
                        returnTotalsBySpec.set(specKey, {
                            name: i.name,
                            totalQty: Math.abs(i.quantity),
                            totalAvail: totalSpecAvail,
                            hasMatch: allSpecBuckets.length > 0
                        });
                    }

                    // No.122: 表示・追加ガードと完全に同じ突合関数で対象納品枠を特定する
                    const matchedHist = matchReturnHistoryBucket(i, siteHistoryItems);
                    const k = matchedHist
                        ? matchedHist.historyKey
                        : (rawHistKey || `${baseName}__${model}__${dims}__${itemPrice}__${explicitMonth || ''}`);
                    const avail = matchedHist
                        ? matchedHist.availableQuantity
                        : ((rawHistKey || explicitMonth) ? 0 : (allSpecBuckets.length > 0 ? totalSpecAvail : undefined));
                    const prev = returnTotalsByKey.get(k);
                    if (prev) {
                        prev.totalQty += Math.abs(i.quantity);
                    } else {
                        returnTotalsByKey.set(k, { name: i.name, totalQty: Math.abs(i.quantity), avail });
                    }
                });

                const overKeyNames = Array.from(returnTotalsByKey.values())
                    .filter(entry => entry.avail === undefined || entry.totalQty > entry.avail)
                    .map(entry => entry.name);
                const overSpecNames = Array.from(returnTotalsBySpec.values())
                    .filter(entry => !entry.hasMatch || entry.totalQty > entry.totalAvail)
                    .map(entry => entry.name);
                const overNames = Array.from(new Set([...overKeyNames, ...overSpecNames]));

                if (overNames.length > 0) {
                    const names = overNames.join(', ');
                    if (!window.confirm(`${names} の返品数が納品実績を超えていますが、よろしいですか？`)) {
                        setIsSaving(false);
                        savingLockRef.current = false;
                        return;
                    }
                }
            }

            if (isProvEdit) {
                const targetCustObj = findCustomerByName(customerName);
                const custGlobalCovers = slips.filter(s =>
                    s.type === 'cover' &&
                    isSlipMatchingCustomer(s, customerName, targetCustObj) &&
                    s.constructionName === '全現場一括集計'
                );
                const findCoverForDate = (dStr: string) => {
                    if (!dStr || !/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return undefined;
                    return custGlobalCovers.find(cov => {
                        const p = getCoverPeriod(cov);
                        return Boolean(p && p.start <= dStr && dStr <= p.end);
                    });
                };
                const slipCover = findCoverForDate(slipDate);
                const issuedOtherCovers = new Set<string>();
                processedItems.forEach(i => {
                    const qty = i.deliveredQuantity ?? i.quantity;
                    if (qty === 0) return;
                    const effDate = i.date || slipDate;
                    const itemCover = findCoverForDate(effDate);
                    if (itemCover && (!slipCover || itemCover.id !== slipCover.id)) {
                        const p = getCoverPeriod(itemCover);
                        issuedOtherCovers.add(
                            `${itemCover.slipNumber || '発行済請求書'}${p ? `（${p.start}〜${p.end}）` : ''}`
                        );
                    }
                });
                if (issuedOtherCovers.size > 0) {
                    const coversLabel = Array.from(issuedOtherCovers).join('、');
                    const ok = window.confirm(
                        `⚠️ 明細の納品日に、すでに発行済みの請求書期間（${coversLabel}）が含まれています。\n\n` +
                        `このまま保存すると、この明細は該当の発行済み請求書の「再作成」を行うまで請求書へ反映されなくなります。\n` +
                        `保存してよろしいですか？`
                    );
                    if (!ok) {
                        setIsSaving(false);
                        savingLockRef.current = false;
                        return;
                    }
                }
            }

            const total = processedItems.reduce((s, i) => {
                const isProvEdit = editingSlipId && archivedSlips.find(sl => sl.id === editingSlipId)?.type === 'provisional';
                const qtyToUse = isProvEdit ? (i.deliveredQuantity ?? i.quantity) : i.quantity;
                return s + ((i.appliedPrice || 0) * qtyToUse);
            }, 0);

            const canonicalSiteName = activeMode === 'return'
                ? (existingSiteNames.find(es => es === siteName.trim()) || existingSiteNames.find(es => normalizeForSearch(es) === normalizeForSearch(siteName.trim())) || siteName.trim())
                : siteName;

            const matchedCustomer = findCustomerByName(customerName);
            const finalCustomerId = matchedCustomer?.id;
            let finalSiteId: string | undefined = undefined;

            if (matchedCustomer && canonicalSiteName && canonicalSiteName.trim()) {
                const sTrim = canonicalSiteName.trim();
                const existingSite = matchedCustomer.sites?.find((s: any) => s.name === sTrim);
                if (existingSite) {
                    finalSiteId = existingSite.id;
                } else {
                    const newSite = { id: generateId(), name: sTrim, createdAt: Date.now() };
                    const updatedSites = [...(matchedCustomer.sites || []), newSite];
                    finalSiteId = newSite.id;
                    await storage.updateCustomer(matchedCustomer.id, { sites: updatedSites });
                }
            }

            if (editingSlipId) {
                const targetSlip = slips.find(sl => sl.id === editingSlipId);
                const updateData: Partial<Slip> = {
                    date: slipDate, orderDate, customerName, constructionName: canonicalSiteName, 
                    customerId: finalCustomerId, siteId: finalSiteId, items: processedItems,
                    totalAmount: total, taxAmount: Math.round(total * 0.1), grandTotal: Math.round(total * 1.1),
                    note, deliveryTime: time, deliveryDestination: dest, orderingPerson, customerOrderNumber, receivingPerson
                };
                try {
                    await storage.updateSlip(editingSlipId, updateData);
                    // 連動更新: 同一 slipNumber や groupId を持つ関連伝票(provisional/outbound)にも注文番号等を適用
                    if (targetSlip?.slipNumber) {
                        const relatedSlips = slips.filter(sl => sl.id !== editingSlipId && (sl.slipNumber === targetSlip.slipNumber || (targetSlip.groupId && sl.groupId === targetSlip.groupId)));
                        for (const rel of relatedSlips) {
                            if (rel.id) {
                                await storage.updateSlip(rel.id, {
                                    customerOrderNumber,
                                    orderingPerson,
                                    receivingPerson,
                                    customerName,
                                    constructionName: canonicalSiteName
                                });
                            }
                        }
                    }
                    setEditingSlipId(null);
                    onClearCart();
                    setSiteName('');
                    if (onClearDefaultSite) onClearDefaultSite();
                    setOrderingPerson('');
                    setCustomerOrderNumber('');
                    setNote('');
                    setTime('none');
                    setDest('none');
                    setSlipDate(getTodayJSTString());
                    setOrderDate(getTodayJSTString());
                    handleTabChange(preEditTab);
                } catch (e: any) {
                    alert(`保存に失敗しました: ${e?.message || '不明なエラー'}`);
                }
                return;
            } else {
                const gid = generateId();
                const sNo = generateSlipNumber();
                const newSlip: Omit<Slip, 'id'> = {
                    createdAt: Date.now(), date: slipDate, orderDate, customerName, constructionName: canonicalSiteName, 
                    customerId: finalCustomerId, siteId: finalSiteId, items: processedItems.map(i => ({ ...i, sourceSlipNo: sNo })),
                    totalAmount: total, taxAmount: Math.round(total * 0.1), grandTotal: Math.round(total * 1.1),
                    note, deliveryTime: time, deliveryDestination: dest, groupId: gid, slipNumber: sNo,
                    orderingPerson, customerOrderNumber, receivingPerson, type: activeMode === 'return' ? 'return' : 'outbound', isClosed: activeMode === 'return',
                    // 欠品伝票から再作成した場合はフラグを付与（出庫待ちタブで「再」マーク表示に使用）
                    ...(reslipToDeleteId ? { isFromReslip: true } : {})
                };
                try {
                    const newId = await storage.addSlipAtomic(cleanForFirestore(newSlip), reslipToDeleteId);
                    if (reslipToDeleteId) {
                        setReslipToDeleteId(null);
                    }
                    setForceDisplayPrice(false);
                    setPrintingSlips(splitSlipIntoPages({ ...newSlip, id: newId } as Slip));
                    onClearCart();
                    setSiteName('');
                    setOrderingPerson('');
                    setCustomerOrderNumber('');
                    setNote('');
                    setTime('none');
                    setDest('none');
                    setSlipDate(getTodayJSTString());
                    setOrderDate(getTodayJSTString());
                    handleTabChange(activeMode === 'return' ? 'history' : 'pending');
                } catch (e: any) {
                    alert(`伝票の保存に失敗しました: ${e?.message || '不明なエラー'}`);
                }
            }
        } finally {
            savingLockRef.current = false;
            setIsSaving(false);
        }
    };

    const handleConfirmDelivery = async () => {
        if (!confirmingOutbound || isSaving || savingLockRef.current) return;
        if (!issuerName.trim()) {
            alert('出庫担当者の名前を入力してください。');
            return;
        }
        const issuer = issuerName.trim();

        // キーを正しく ${item.id}-${idx} 形式で参照（バリデーション）
        const hasNegativeQuantity = confirmingOutbound.items.some((i, idx) => (actualQuantities[`${i.id}-${idx}`] ?? i.quantity) < 0);
        if (hasNegativeQuantity) {
            alert('エラー: 出庫数にマイナスの値が含まれています。0以上の数値を入力してください。');
            return;
        }

        const hasOverQuantity = confirmingOutbound.items.some((i, idx) => (actualQuantities[`${i.id}-${idx}`] ?? i.quantity) > i.quantity);
        if (hasOverQuantity && !window.confirm('受注数を超える数量が入力されています。よろしいですか？')) {
            return;
        }

        // No.32: 出庫実数があるのに単価が0円以下の明細がある場合、仮納品書（請求元）確定前に必ず止めて警告する
        const zeroPriceDeliveryRows = confirmingOutbound.items
            .map((i, idx) => ({ item: i, actual: actualQuantities[`${i.id}-${idx}`] ?? i.quantity }))
            .filter(({ item, actual }) => actual > 0 && (item.appliedPrice ?? 0) <= 0 && !(item.name || '').includes('【調整品目】'));
        if (zeroPriceDeliveryRows.length > 0) {
            const detail = zeroPriceDeliveryRows.slice(0, 15).map(({ item, actual }) => {
                const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
                return `・${item.name || '(名称未設定)'}${spec ? ` (${spec})` : ''} — 出庫数: ${actual} / 単価: ¥${(item.appliedPrice ?? 0).toLocaleString()}`;
            }).join('\n') + (zeroPriceDeliveryRows.length > 15 ? `\n…他 ${zeroPriceDeliveryRows.length - 15} 件` : '');
            const ok = window.confirm(
                `⚠️ タダ渡し防止アラート：実出庫数があるのに単価が 0円以下 の明細が ${zeroPriceDeliveryRows.length} 件あります！\n\n` +
                `${detail}\n\n` +
                `このまま確定すると ¥0 で仮納品書・請求書に載ります。\n` +
                `単価を入れ直す場合は「キャンセル」を押し、出庫待ちの編集（鉛筆アイコン）から単価を入力してください。\n` +
                `無償・先売上済などで本当に ¥0 のまま確定してよろしいですか？`
            );
            if (!ok) return;
        }

        // No.44: 出庫確定時にも原価割れ（売価 < 仕入値）を警告して知らせる
        const reverseMarginDeliveryRows = confirmingOutbound.items
            .map((i, idx) => ({ item: i, actual: actualQuantities[`${i.id}-${idx}`] ?? i.quantity }))
            .filter(({ item, actual }) => actual > 0 && (item.costPrice || 0) > 0 && (item.appliedPrice ?? 0) > 0 && (item.appliedPrice ?? 0) < (item.costPrice || 0) && !(item.name || '').includes('【調整品目】'));
        if (reverseMarginDeliveryRows.length > 0) {
            const detail = reverseMarginDeliveryRows.slice(0, 15).map(({ item, actual }) => {
                const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
                const loss = ((item.costPrice || 0) - (item.appliedPrice ?? 0)) * actual;
                return `・${item.name || '(名称未設定)'}${spec ? ` (${spec})` : ''} — 仕入: ¥${(item.costPrice || 0).toLocaleString()} ＞ 売価: ¥${(item.appliedPrice ?? 0).toLocaleString()} × ${actual}（計 -¥${loss.toLocaleString()}）`;
            }).join('\n') + (reverseMarginDeliveryRows.length > 15 ? `\n…他 ${reverseMarginDeliveryRows.length - 15} 件` : '');
            const ok = window.confirm(
                `⚠️ 原価割れ（逆ザヤ）アラート：仕入値を下回る単価の明細が ${reverseMarginDeliveryRows.length} 件あります。\n\n` +
                `${detail}\n\n` +
                `単価を修正する場合は「キャンセル」を押してください。\nこのまま仮納品書を確定してよろしいですか？`
            );
            if (!ok) return;
        }

        savingLockRef.current = true;
        setIsSaving(true);
        try {
            const missingItems: SlipItem[] = [];
            // 仮納品書用：全受注品目を含める（出庫数が0でも行として表示する）
            const allProvItems: SlipItem[] = [];
            confirmingOutbound.items.forEach((item, idx) => {
                const key = `${item.id}-${idx}`;
                // actualQuantities[key] が 0 の場合も正しく取得するため ?? を使用
                const actual = (actualQuantities[key] !== undefined && actualQuantities[key] !== null)
                    ? actualQuantities[key]
                    : item.quantity;
                const shortage = item.quantity - actual;

                const price = item.appliedPrice || 0;

                // 仮納品書には全品目を入れる（受注数＝quantity、出庫数＝actual。出庫0でも行を削除しない）
                allProvItems.push({
                    ...item,
                    appliedPrice: price,
                    quantity: item.quantity,
                    deliveredQuantity: actual,
                    sourceSlipNo: confirmingOutbound.slipNumber
                });
                // 不足数が1以上の場合は欠品伝票(再伝票)のアイテムとして記録
                if (shortage > 0) {
                    missingItems.push({
                        ...item,
                        appliedPrice: price,
                        quantity: shortage,
                        deliveredQuantity: 0
                    });
                }
            });

            const total = allProvItems.reduce((s, i) => s + ((i.appliedPrice || 0) * (i.deliveredQuantity ?? 0)), 0);
            const provSlip: Omit<Slip, 'id'> = {
                ...cleanForFirestore(confirmingOutbound),
                type: 'provisional',
                items: allProvItems,
                totalAmount: total,
                grandTotal: Math.round(total * 1.1),
                taxAmount: Math.round(total * 0.1),
                slipNumber: confirmingOutbound.slipNumber,
                createdAt: Date.now(),
                issuerPerson: issuer,
                isClosed: true,
                isHandled: true
            };

            if (!confirmingOutbound.id) {
                alert('エラー: 出庫伝票IDが見つかりません。');
                return;
            }

            const existingProv = slips.find(s => s.type === 'provisional' && s.slipNumber === confirmingOutbound.slipNumber);
            const rsSlipNo = `${confirmingOutbound.slipNumber}-RES`;
            const existingReslip = slips.find(s => s.type === 'reslip' && s.slipNumber === rsSlipNo);

            const rsPayload: Omit<Slip, 'id'> | null = missingItems.length > 0
                ? {
                    ...cleanForFirestore(confirmingOutbound),
                    type: 'reslip',
                    items: missingItems,
                    totalAmount: 0,
                    taxAmount: 0,
                    grandTotal: 0,
                    slipNumber: rsSlipNo,
                    createdAt: Date.now() + 50,
                    note: (confirmingOutbound.note || '') + ' [欠品分再伝票]',
                    isClosed: false
                }
                : null;

            const { provId, reslipId } = await storage.confirmDeliveryAtomic({
                outboundId: confirmingOutbound.id,
                provSlip: cleanForFirestore(provSlip),
                existingProvId: existingProv?.id,
                reslip: rsPayload ? cleanForFirestore(rsPayload) : null,
                existingReslipId: existingReslip?.id
            });

            if (missingItems.length > 0 && rsPayload) {
                setConfirmingOutbound(null);
                setIssuerName('');
                handleTabChange('reslip');
                setPrintingSlips([
                    ...splitSlipIntoPages({ ...provSlip, id: provId } as Slip),
                    ...splitSlipIntoPages({ ...rsPayload, id: reslipId || generateId() } as Slip)
                ]);
            } else {
                setConfirmingOutbound(null);
                setIssuerName('');
                handleTabChange('pending');
                setPrintingSlips(splitSlipIntoPages({ ...provSlip, id: provId } as Slip));
            }
        } catch (e: any) {
            if (e?.message === 'ALREADY_CONFIRMED') {
                alert('この出庫伝票は既に別の画面で確定済みです。');
                setConfirmingOutbound(null);
                setIssuerName('');
            } else if (e?.message === 'OUTBOUND_NOT_FOUND') {
                alert('元の出庫伝票が既に削除されているため、確定できませんでした。');
                setConfirmingOutbound(null);
                setIssuerName('');
            } else {
                alert(`出庫確定処理に失敗しました（通信または権限エラー）。データは変更されていません。
詳細: ${e?.message || '不明なエラー'}`);
            }
        } finally {
            savingLockRef.current = false;
            setIsSaving(false);
        }
    };

    const handleInvoiceIssuance = async (
        cName: string,
        targetSite: string | null,
        _passedSlips: Slip[],
        options?: {
            customPeriod?: { start: string; end: string } | null;
            reissueCover?: Slip | null;
        }
    ) => {
        if (isInvoiceSnapshotBusy) return;
        const matchedCustomer = findCustomerByName(cName);
        const closingDay = matchedCustomer?.closingDay || 99;
        const customerGlobalCovers = slips.filter(s =>
            s.type === 'cover' &&
            isSlipMatchingCustomer(s, cName, matchedCustomer) &&
            s.constructionName === '全現場一括集計'
        );

        const activeCustomPeriod = options?.customPeriod !== undefined
            ? options.customPeriod
            : (customPeriodsByCustomer[cName] || null);
        const reissueGlobalCover = (!targetSite && options?.reissueCover) ? options.reissueCover : null;
        const reissueSiteCover = (targetSite && options?.reissueCover) ? options.reissueCover : null;

        const resolvedPeriod = resolveCustomerBillingPeriod({
            targetMonth,
            closingDay,
            customerGlobalCovers,
            customPeriod: reissueSiteCover ? getCoverPeriod(reissueSiteCover) : activeCustomPeriod,
            reissueCover: reissueGlobalCover
        });
        const { start, end } = resolvedPeriod;

        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) {
            alert('集計期間の開始日と終了日（請求締日）を正しく指定してください（開始日 ≦ 請求締日）。');
            return;
        }

        const safeCustKey = matchedCustomer?.id || encodeURIComponent(cName).replace(/[%\/.#$[\]]/g, '_');

        // 一括請求時の既存表紙判定・番号決定・期間重複ガード・未請求隙間チェック（No.124）
        let existingGlobalCover: Slip | undefined = undefined;
        let globalSlipNumber = '';
        let deterministicGlobalCoverId = '';
        let resolvedPeriodToken = getInvoicePeriodToken(end, closingDay);
        let duplicateGlobalCoversToClean: Slip[] = [];

        if (!targetSite) {
            const candidateSlipNo = `INV-${resolvedPeriodToken}`;
            const coverByCandidateNo = customerGlobalCovers.filter(c => c.slipNumber === candidateSlipNo);
            // 開始日と終了日の両方が一致する既存表紙だけを再作成対象とする（終了日だけ同じ場合は重複チェックで止める・QA id=252 1つ目）
            const samePeriodCoverByCandidate = coverByCandidateNo.find(c => {
                const p = getCoverPeriod(c);
                return Boolean(p && p.start === start && p.end === end);
            });

            if (reissueGlobalCover) {
                existingGlobalCover = reissueGlobalCover;
            } else if (resolvedPeriod.matchedExistingCover) {
                existingGlobalCover = resolvedPeriod.matchedExistingCover as Slip;
            } else if (samePeriodCoverByCandidate) {
                existingGlobalCover = samePeriodCoverByCandidate;
            }

            // 通常番号(INV-YYYYMM)が別締日の既存表紙（例: 12/15締めのINV-202612）で使われている場合は YYYYMMDD 番号へ回避
            if (!existingGlobalCover && coverByCandidateNo.length > 0) {
                resolvedPeriodToken = end.replace(/-/g, '');
            } else if (existingGlobalCover?.slipNumber?.startsWith('INV-')) {
                resolvedPeriodToken = existingGlobalCover.slipNumber.slice(4);
            }

            const ids = buildInvoiceIdentifiers({
                endDate: end,
                closingDay,
                safeCustKey,
                existingGlobalSlipNumber: existingGlobalCover?.slipNumber,
                existingGlobalCoverId: existingGlobalCover?.id,
                periodTokenOverride: resolvedPeriodToken
            });
            globalSlipNumber = ids.globalSlipNumber;
            deterministicGlobalCoverId = ids.globalCoverId;

            if (existingGlobalCover?.id) {
                duplicateGlobalCoversToClean = customerGlobalCovers.filter(mc => {
                    const mp = getCoverPeriod(mc);
                    return Boolean(
                        mc.id &&
                        mc.id !== existingGlobalCover!.id &&
                        mc.slipNumber === globalSlipNumber &&
                        mp && mp.start === start && mp.end === end
                    );
                });
            }

            // 1. 期間重複チェック（1日でも重なれば発行前に停止して重なる請求書を表示・QA id=257 3つ目）
            const overlaps = findOverlappingGlobalCovers(start, end, customerGlobalCovers, existingGlobalCover?.id);
            if (overlaps.length > 0) {
                const overlapLines = overlaps
                    .map(o => `・${o.cover.slipNumber || '(番号なし)'}（${o.period.start} 〜 ${o.period.end}）`)
                    .join('\n');
                const latestOverlapEnd = overlaps[overlaps.length - 1].period.end;
                const suggestedStart = shiftIsoDate(latestOverlapEnd, 1);
                const canSuggestStart = overlaps.every(o => o.period.end < end && o.period.start <= start);
                const guidance = canSuggestStart
                    ? `「期間指定」から、開始日を前の請求締日の翌日（${suggestedStart}）へ直して発行してください。\n※ まだお客様へ渡していない最新の請求書に限り、「取消」で消してから出し直すこともできます（すでにお客様へ渡した請求書は取り消さないでください）。`
                    : `まだお客様へ渡していない請求書であれば、対象月をその請求書の終わりの日の月にして、控えの右の「取消」を押してから正しい期間で出し直してください（すでにお客様へ渡した請求書は取り消さないでください）。`;
                alert(
                    `⚠️ すでに発行済みの請求書と期間が重なっているため発行できません（二重請求防止）。\n\n` +
                    `指定期間: ${start} 〜 ${end}\n` +
                    `【重なっている請求書】\n${overlapLines}\n\n` +
                    guidance
                );
                return;
            }
        }

        // 履歴検索欄のキーワード残りに左右されないよう、対象顧客の全確定伝票(archivedSlips)からcustomerId優先で集計
        const allSlipsForCustomer = archivedSlips.filter(s => isSlipMatchingCustomer(s, cName, matchedCustomer));

        // 2. 前回請求書の終了日翌日〜今回開始日前日に「どの請求書にも入らない未請求伝票」がある場合は枚数と日付を警告（No.124）
        if (!targetSite) {
            const prevCoversBeforeStart = customerGlobalCovers
                .filter(c => !(existingGlobalCover?.id && c.id === existingGlobalCover.id))
                .map(c => ({ cover: c, period: getCoverPeriod(c) }))
                .filter((x): x is { cover: Slip; period: { start: string; end: string } } => Boolean(x.period && x.period.end < start))
                .sort((a, b) => b.period.end.localeCompare(a.period.end));
            const latestPrev = prevCoversBeforeStart[0];
            if (latestPrev) {
                const gapStart = shiftIsoDate(latestPrev.period.end, 1);
                const gapEnd = shiftIsoDate(start, -1);
                if (gapStart <= gapEnd) {
                    const otherCoveredPeriods = customerGlobalCovers
                        .filter(c => !(existingGlobalCover?.id && c.id === existingGlobalCover.id))
                        .map(c => getCoverPeriod(c))
                        .filter((p): p is { start: string; end: string } => Boolean(p));
                    const isDateCovered = (d: string) => otherCoveredPeriods.some(p => p.start <= d && d <= p.end);

                    const unbilledDates = new Set<string>();
                    let unbilledSlipCount = 0;
                    allSlipsForCustomer.forEach(s => {
                        if (s.type === 'return') {
                            if (s.date >= gapStart && s.date <= gapEnd && !isDateCovered(s.date)) {
                                unbilledSlipCount++;
                                unbilledDates.add(s.date);
                            }
                        } else if (s.type === 'provisional') {
                            const hasItems = Array.isArray(s.items) && s.items.length > 0;
                            const matchingDates: string[] = [];
                            if (hasItems) {
                                s.items.forEach(it => {
                                    const qty = it.deliveredQuantity ?? it.quantity;
                                    if (qty === 0) return;
                                    const effDate = it.date || s.date;
                                    if (effDate >= gapStart && effDate <= gapEnd && !isDateCovered(effDate)) {
                                        matchingDates.push(effDate);
                                    }
                                });
                            } else if (s.date >= gapStart && s.date <= gapEnd && !isDateCovered(s.date)) {
                                matchingDates.push(s.date);
                            }
                            if (matchingDates.length > 0) {
                                unbilledSlipCount++;
                                matchingDates.forEach(d => unbilledDates.add(d));
                            }
                        }
                    });
                    if (unbilledSlipCount > 0) {
                        const sortedDates = Array.from(unbilledDates).sort();
                        const datePreview = sortedDates.slice(0, 10).join(', ') + (sortedDates.length > 10 ? ` …他${sortedDates.length - 10}日` : '');
                        const ok = window.confirm(
                            `⚠️ 前回の請求書（${latestPrev.cover.slipNumber || '前回'}: 〜${latestPrev.period.end}）の翌日から今回の開始日（${start}）の前日までの間に、` +
                            `どの請求書にも入らない未請求の伝票が ${unbilledSlipCount} 枚あります。\n\n` +
                            `該当期間: ${gapStart} 〜 ${gapEnd}\n` +
                            `該当伝票の日付: ${datePreview}\n\n` +
                            `このまま ${start} 〜 ${end} で発行してよろしいですか？`
                        );
                        if (!ok) return;
                    }
                }
            }
        }

        const validSlips = allSlipsForCustomer.filter(s => {
            if (s.type === 'return') {
                return s.date >= start && s.date <= end;
            }
            if (s.type === 'provisional') {
                if (s.items && s.items.length > 0) {
                    return s.items.some(i => {
                        const effDate = i.date || s.date;
                        return effDate >= start && effDate <= end;
                    });
                }
                return s.date >= start && s.date <= end;
            }
            return false;
        });
        if (validSlips.length === 0) return alert("対象期間内に確定済みのデータが存在しません。");

        const siteItemsMap = new Map<string, Map<string, SlipItem & { sourceSlipNo?: string }>>();
        const siteTotals = new Map<string, number>();
        const zeroInvoiceLines: string[] = [];

        validSlips.forEach(s => {
            const currentSKey = formatSiteName(s.constructionName);
            if (targetSite && formatSiteName(targetSite) !== currentSKey) return;

            s.items.forEach(i => {
                const qty = i.deliveredQuantity ?? i.quantity;
                if (qty === 0) return;
                const itemEffDate = s.type === 'return' ? s.date : (i.date || s.date);
                if (itemEffDate && (itemEffDate < start || itemEffDate > end)) return;

                if (!siteItemsMap.has(currentSKey)) siteItemsMap.set(currentSKey, new Map());
                const itemsMap = siteItemsMap.get(currentSKey)!;
                
                // 伝票保存時に確定・凍結された明細の適用単価(appliedPrice)をそのまま使用する（過去伝票の金額変動を防止）
                const price = i.appliedPrice || 0;

                const isReturning = s.type === 'return' || qty < 0;
                if (!isReturning && qty > 0 && price <= 0 && !(i.name || '').includes('【調整品目】')) {
                    zeroInvoiceLines.push(`・[${currentSKey}] ${s.slipNumber || ''} ${i.name || '(名称未設定)'}（数量: ${qty} / 単価: ¥${price.toLocaleString()}）`);
                }
                
                // 集計用キー：日付、伝票番号、種別、品名、メーカー、型式、寸法、単価を全て含めて厳密に区別
                // 寸法や型式の僅かな違い（スペースの有無など）で合算されないよう正規化
                const safeDim = (i.dimensions || '').replace(/\s+/g, '').trim();
                const safeModel = (i.model || '').replace(/\s+/g, '').trim();
                const actualDate = (s.type === 'return' ? (s.date || i.date) : (i.date || s.date));
                const actualOrderDate = s.orderDate || i.orderDate || '';
                const itemKey = `${actualDate}_${actualOrderDate}_${s.slipNumber || 'UNK'}_${isReturning ? 'RET' : 'SALE'}_${i.name}_${i.manufacturer || ''}_${safeModel}_${safeDim}_${price}`;

                if (itemsMap.has(itemKey)) {
                    const ex = itemsMap.get(itemKey)!;
                    ex.quantity += qty;
                    ex.deliveredQuantity = ex.quantity;
                } else {
                    itemsMap.set(itemKey, {
                        ...i,
                        appliedPrice: price,
                        name: isReturning ? `(返品) ${i.name}` : i.name,
                        quantity: qty,
                        deliveredQuantity: qty,
                        date: actualDate,
                        orderDate: actualOrderDate,
                        sourceSlipNo: s.slipNumber
                    });
                }
                
                // 現場別合計を計算（行単位で円丸めし、総括表と現場別内訳の1円ズレを防止）
                siteTotals.set(currentSKey, (siteTotals.get(currentSKey) || 0) + Math.round(price * qty));
            });
        });

        if (siteItemsMap.size === 0) return alert("対象期間内に確定済みのデータが存在しません。");

        // No.32: 請求対象明細に数量あり・単価0円以下の行が含まれる場合は請求発行前に警告して確認を取る
        if (zeroInvoiceLines.length > 0) {
            const detail = zeroInvoiceLines.slice(0, 15).join('\n') + (zeroInvoiceLines.length > 15 ? `\n…他 ${zeroInvoiceLines.length - 15} 件` : '');
            const ok = window.confirm(
                `⚠️ 請求書に単価 ¥0 以下の明細が ${zeroInvoiceLines.length} 件含まれています（タダ渡し防止）。\n\n` +
                `${detail}\n\n` +
                `伝票の単価を修正する場合は「キャンセル」を押してください。\nこのまま ¥0 の明細を含めて請求書を発行してよろしいですか？`
            );
            if (!ok) return;
        }

        const allDocs: Slip[] = [];
        const siteEntries = Array.from(siteTotals.entries());
        const totalNet = siteEntries.reduce((acc, e) => acc + e[1], 0);
        const totalTax = Math.round(totalNet * 0.1);

        if (!targetSite) {
            // 万一過去の同一期間・同一番号の重複cover伝票が存在する場合は1枚に統合して余剰分を削除
            if (duplicateGlobalCoversToClean.length > 0) {
                duplicateGlobalCoversToClean.forEach(mc => {
                    if (mc.id) {
                        storage.deleteInvoiceCoverWithSnapshots(mc.id).catch(console.error);
                    }
                });
            }

            let prevBilling = 0;
            let payRec = 0;

            if (existingGlobalCover) {
                prevBilling = existingGlobalCover.previousBillingAmount || 0;
                payRec = existingGlobalCover.paymentReceived || 0;
            } else {
                // 初回発行時: 今回開始日の前日に終わる一括表紙から取得し、無ければ暦の前月番号(INV-YYYYMM)へフォールバック（No.124）
                const prevCover = findPreviousBillingCover({
                    start,
                    end,
                    customerGlobalCovers,
                    excludeCoverId: existingGlobalCover?.id
                });
                if (prevCover) {
                    prevBilling = prevCover.grandTotal || 0;
                }
            }

            const carriedFwd = prevBilling - payRec;
            const currentGrandTotal = carriedFwd + totalNet + totalTax;

            // 新規の一括請求書を発行する前に、番号・期間・前回御請求額を確認表示（未来日の警告含む・QA id=257 1つ目）
            if (!existingGlobalCover) {
                const todayStr = getTodayJSTString();
                const futureWarn = end > todayStr
                    ? `\n⚠️ 請求締日（${end}）が今日（${todayStr}）より後の日付になっています。年・月日に間違いがないかご確認ください。\n`
                    : '';
                const ok = window.confirm(
                    `以下の内容で一括請求書を発行しますか？\n\n` +
                    `取引先: ${cName}\n` +
                    `請求書番号: ${globalSlipNumber}\n` +
                    `対象期間: ${start} 〜 ${end}\n` +
                    `前回御請求額: ¥${prevBilling.toLocaleString()}\n` +
                    `今回売上額: ¥${totalNet.toLocaleString()}（消費税: ¥${totalTax.toLocaleString()}）\n` +
                    `今回御請求額: ¥${currentGrandTotal.toLocaleString()}` +
                    futureWarn
                );
                if (!ok) return;
            }

            const coverData: Omit<Slip, 'id'> = {
                customerName: cName,
                ...(matchedCustomer?.id ? { customerId: matchedCustomer.id } : {}),
                constructionName: '全現場一括集計',
                items: [],
                totalAmount: totalNet,
                taxAmount: totalTax,
                grandTotal: currentGrandTotal,
                date: end,
                orderDate: start,
                periodStart: start,
                periodEnd: end,
                type: 'cover',
                createdAt: existingGlobalCover?.createdAt || Date.now(),
                siteSummaries: siteEntries.map(([name, total]) => ({ name, total })),
                deliveryTime: 'none',
                deliveryDestination: 'none',
                slipNumber: globalSlipNumber,
                isClosed: true,
                previousBillingAmount: prevBilling,
                paymentReceived: payRec,
                carriedForwardAmount: carriedFwd
            };

            const coverDocId = existingGlobalCover?.id || deterministicGlobalCoverId;
            allDocs.push({
                ...coverData,
                id: coverDocId
            } as Slip);
        }

        // 現場名から一意で読みやすい伝票番号用コードを生成（先頭4文字の重複および空白有無のみの別現場の番号衝突を防止）
        const buildSiteSlipCode = (name: string) => {
            const trimmed = name.trim() || '一般・共通';
            const clean = trimmed.replace(/\u0020+/g, '_').replace(/\u3000+/g, '＿').replace(/\s+/g, '_');
            if (clean.length <= 16) return clean;
            let h = 2166136261;
            for (let idx = 0; idx < trimmed.length; idx++) {
                h ^= trimmed.charCodeAt(idx);
                h = Math.imul(h, 16777619);
            }
            const hashStr = (h >>> 0).toString(36).toUpperCase().slice(0, 4);
            return `${clean.slice(0, 8)}-${clean.slice(-4)}-${hashStr}`;
        };

        // 現場別明細の期間トークン（一括時は表紙トークンに揃え、単独現場時は再作成対象または終了日基準で決定）
        const targetSiteToken = (() => {
            if (!targetSite) return resolvedPeriodToken;
            if (reissueSiteCover?.slipNumber) {
                const m = reissueSiteCover.slipNumber.match(/^DET-(\d{6,8})-/);
                if (m) return m[1];
            }
            const candidate = getInvoicePeriodToken(end, closingDay);
            const formattedTarget = formatSiteName(targetSite);
            const existingSamePrefixOtherEnd = slips.find(s =>
                s.type === 'cover' &&
                isSlipMatchingCustomer(s, cName, matchedCustomer) &&
                s.constructionName === formattedTarget &&
                s.slipNumber?.startsWith(`DET-${candidate}-`) &&
                getCoverPeriod(s)?.end !== end
            );
            return existingSamePrefixOtherEnd ? end.replace(/-/g, '') : candidate;
        })();

        siteItemsMap.forEach((items, sName) => {
            if (targetSite && formatSiteName(targetSite) !== sName) return;
            const sItems = Array.from(items.values()).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
            const sNet = sItems.reduce((acc, b) => acc + Math.round((b.appliedPrice || 0) * (b.deliveredQuantity || 0)), 0);
            // No.51: 一括請求（総括表あり）の場合はインボイス原則に従い消費税は総括表で1回丸め、現場別・明細側は税抜内訳とする（単独現場発行時のみ現場単位で算出）
            const isPartOfGlobalInvoice = !targetSite;
            const sTax = isPartOfGlobalInvoice ? 0 : Math.round(sNet * 0.1);
            const siteIds = buildInvoiceIdentifiers({
                endDate: end,
                closingDay,
                safeCustKey,
                siteCode: buildSiteSlipCode(sName),
                periodTokenOverride: targetSiteToken
            });
            const siteSlipNo = (targetSite && reissueSiteCover?.slipNumber) ? reissueSiteCover.slipNumber : siteIds.siteSlipNumber!;
            
            const baseMeta: any = { customerName: cName, constructionName: sName, totalAmount: sNet, taxAmount: sTax, grandTotal: sNet + sTax, isPartOfGlobalInvoice, date: end, orderDate: start, periodStart: start, periodEnd: end, createdAt: Date.now(), isClosed: true, slipNumber: siteSlipNo };
            allDocs.push({ ...baseMeta, id: 'site-cover-' + sName, type: 'cover' });
            // 納品明細書 (伝票別分割表示)
            const slipGroups = new Map<string, (SlipItem & { sourceSlipNo?: string })[]>();
            sItems.forEach(i => {
                const sNo = i.sourceSlipNo || 'unknown';
                if (!slipGroups.has(sNo)) slipGroups.set(sNo, []);
                slipGroups.get(sNo)!.push(i);
            });

            Array.from(slipGroups.entries()).sort((a, b) => {
                const dateA = a[1][0]?.date || 'unknown';
                const dateB = b[1][0]?.date || 'unknown';
                const dateCmp = dateA.localeCompare(dateB);
                if (dateCmp !== 0) return dateCmp;
                return a[0].localeCompare(b[0]);
            }).forEach(([sourceSlipNo, dItems]) => {
                const orderDate = dItems[0]?.orderDate || '';
                const dNet = dItems.reduce((acc, b) => acc + Math.round((b.appliedPrice || 0) * (b.deliveredQuantity || 0)), 0);
                const dTax = isPartOfGlobalInvoice ? 0 : Math.round(dNet * 0.1);
                
                // 元伝票の決定: 対象月の確定伝票(validSlips)の中から provisional を最優先で検索
                const originalSlip = validSlips.find(s => s.slipNumber === sourceSlipNo && s.type === 'provisional')
                    || allSlipsForCustomer.find(s => s.slipNumber === sourceSlipNo && s.type === 'provisional')
                    || slips.find(s => s.slipNumber === sourceSlipNo && s.type === 'provisional')
                    || validSlips.find(s => s.slipNumber === sourceSlipNo && s.type === 'return')
                    || slips.find(s => s.slipNumber === sourceSlipNo && s.customerOrderNumber && s.customerOrderNumber.trim() !== '')
                    || slips.find(s => s.slipNumber === sourceSlipNo);

                const date = originalSlip?.date || dItems[0]?.date || 'unknown';

                // 納品書のみに直接入力された個別の注文番号を適用（現場名からの英数字切り出しは一切行わない）
                const deliveryOrderNo = (originalSlip?.customerOrderNumber && originalSlip.customerOrderNumber.trim() !== '') 
                    ? originalSlip.customerOrderNumber.trim() 
                    : undefined;

                const dTotalPages = Math.max(1, Math.ceil(dItems.length / 16));
                for (let i = 0; i < dItems.length; i += 16) {
                    const chunk = dItems.slice(i, i + 16);
                    const chunkNet = chunk.reduce((acc, b) => acc + ((b.appliedPrice || 0) * (b.deliveredQuantity || 0)), 0);
                    const dPageNum = Math.floor(i / 16) + 1;
                    allDocs.push({
                        ...baseMeta,
                        id: `delivery-${sName}-${sourceSlipNo}-${i}`,
                        type: 'delivery',
                        items: chunk as SlipItem[],
                        totalAmount: chunkNet,
                        documentTotal: dNet,
                        documentTax: dTax,
                        documentGrandTotal: dNet + dTax,
                        docPageNum: dPageNum,
                        docTotalPages: dTotalPages,
                        date: date,
                        orderDate: originalSlip?.orderDate || orderDate || '',
                        slipNumber: `DLV-${sourceSlipNo}${i > 0 ? `-${i/16 + 1}` : ''}`,
                        deliveryDestination: originalSlip?.deliveryDestination || 'none',
                        deliveryTime: originalSlip?.deliveryTime || 'none',
                        note: originalSlip?.note || '',
                        orderingPerson: originalSlip?.orderingPerson,
                        customerOrderNumber: deliveryOrderNo,
                        receivingPerson: originalSlip?.receivingPerson,
                        issuerPerson: originalSlip?.issuerPerson,
                        deliveryPerson: originalSlip?.deliveryPerson,
                        receiverPerson: originalSlip?.receiverPerson
                    });
                }
            });

            // 請求明細書 (一覧形式維持)
            const sTotalPages = Math.max(1, Math.ceil(sItems.length / 16));
            for (let i = 0; i < sItems.length; i += 16) {
                const chunk = sItems.slice(i, i + 16);
                const chunkNet = chunk.reduce((acc, b) => acc + ((b.appliedPrice || 0) * (b.deliveredQuantity || 0)), 0);
                const sPageNum = Math.floor(i / 16) + 1;
                allDocs.push({
                    ...baseMeta,
                    id: `invoice-${sName}-${i}`,
                    type: 'invoice',
                    items: chunk,
                    totalAmount: chunkNet,
                    documentTotal: sNet,
                    documentTax: sTax,
                    documentGrandTotal: sNet + sTax,
                    docPageNum: sPageNum,
                    docTotalPages: sTotalPages,
                    slipNumber: `${siteSlipNo}-I${sPageNum}`
                } as Slip);
            }
        });

        // 発行時点の請求書一式（現場別計算書・納品明細書・請求明細書）を「発行済請求書控え」として分割固定保存（No.123）
        // 表紙本体には控えページを入れず、1MiB制限を超えない分割チャンクへ保存完了してから印刷プレビューを開く
        if (allDocs.length > 0) {
            const snapshotSavedAt = Date.now();
            const snapshotPages = allDocs.slice(1).map(d => JSON.parse(JSON.stringify(d)) as Slip);
            const safeCustKey = matchedCustomer?.id || encodeURIComponent(cName).replace(/[%\/.#$[\]]/g, '_');

            setIsInvoiceSnapshotBusy(true);
            try {
                if (!targetSite) {
                    const { snapshotPages: _drop, ...lightCoverDoc } = allDocs[0] as any;
                    const coverDocId = lightCoverDoc.id || deterministicGlobalCoverId;
                    const lightCoverData = cleanForFirestore({
                        ...lightCoverDoc,
                        ...(matchedCustomer?.id ? { customerId: matchedCustomer.id } : {})
                    });
                    const savedMeta = await storage.saveInvoiceCoverWithSnapshot({
                        coverId: coverDocId,
                        coverData: lightCoverData,
                        snapshotPages,
                        snapshotSavedAt,
                        previousChunkIds: existingGlobalCover?.snapshotChunkIds
                    });
                    allDocs[0] = {
                        ...lightCoverDoc,
                        id: coverDocId,
                        snapshotVersion: 2,
                        snapshotChunkIds: savedMeta.snapshotChunkIds,
                        snapshotPageCount: savedMeta.snapshotPageCount,
                        snapshotSavedAt
                    };
                    delete latestCoverInputRef.current[coverDocId];
                } else {
                    const { snapshotPages: _drop, ...lightSiteCoverDoc } = allDocs[0] as any;
                    const formattedSite = formatSiteName(lightSiteCoverDoc.constructionName);
                    const safeSiteKey = encodeURIComponent(formattedSite).replace(/[%\/.#$[\]]/g, '_');
                    const siteIds = buildInvoiceIdentifiers({
                        endDate: end,
                        closingDay,
                        safeCustKey,
                        safeSiteKey,
                        periodTokenOverride: targetSiteToken
                    });
                    const existingSiteCover = reissueSiteCover || slips.find(s =>
                        s.type === 'cover' &&
                        isSlipMatchingCustomer(s, cName, matchedCustomer) &&
                        s.constructionName === formattedSite &&
                        (
                            s.id === siteIds.siteCoverId ||
                            (s.slipNumber?.startsWith(`DET-${targetSiteToken}-`) && getCoverPeriod(s)?.end === end)
                        )
                    );
                    const siteCoverDocId = existingSiteCover?.id || siteIds.siteCoverId!;
                    const lightSiteCoverData = cleanForFirestore({
                        ...lightSiteCoverDoc,
                        ...(matchedCustomer?.id ? { customerId: matchedCustomer.id } : {})
                    });
                    const savedMeta = await storage.saveInvoiceCoverWithSnapshot({
                        coverId: siteCoverDocId,
                        coverData: lightSiteCoverData,
                        snapshotPages,
                        snapshotSavedAt,
                        previousChunkIds: existingSiteCover?.snapshotChunkIds
                    });
                    allDocs[0] = {
                        ...lightSiteCoverDoc,
                        id: siteCoverDocId,
                        snapshotVersion: 2,
                        snapshotChunkIds: savedMeta.snapshotChunkIds,
                        snapshotPageCount: savedMeta.snapshotPageCount,
                        snapshotSavedAt
                    };
                }
            } catch (err: any) {
                console.error('Failed to save invoice cover and snapshot:', err);
                alert(
                    `請求書の表紙・発行済控えの保存に失敗しました。\n` +
                    `通信状態を確認して、もう一度お試しください。\n\n` +
                    `詳細: ${err?.message || String(err)}`
                );
                return;
            } finally {
                setIsInvoiceSnapshotBusy(false);
            }
        }

        setPreviewSaveError(null);
        setPrintingSlips(allDocs);
    };

    const handleCancelLatestInvoice = async (cName: string, matchedCustObj: Customer | undefined, cover: Slip) => {
        if (isInvoiceSnapshotBusy || !cover.id) return;
        const customerGlobalCovers = slips.filter(s =>
            s.type === 'cover' &&
            isSlipMatchingCustomer(s, cName, matchedCustObj) &&
            s.constructionName === '全現場一括集計'
        );
        const latestCover = findLatestGlobalCover(customerGlobalCovers);
        if (!latestCover || latestCover.id !== cover.id) {
            alert('取り消せるのは、この取引先の最新の請求書（最も新しい締日の請求書）だけです。');
            return;
        }
        const period = getCoverPeriod(cover);
        const periodStr = period ? `${period.start} 〜 ${period.end}` : (cover.date || '');
        const ok = window.confirm(
            `最新の請求書「${cover.slipNumber || '(番号なし)'}」を取り消しますか？\n\n` +
            `取引先: ${cName}\n` +
            `対象期間: ${periodStr}\n` +
            `今回御請求額: ¥${(cover.grandTotal || 0).toLocaleString()}\n\n` +
            `※ 表紙と保存済みの発行済控えが削除され、正しい期間で出し直せるようになります。\n` +
            `※ 表紙に手入力した「前回御請求額」「今回御入金額」も一緒に消えます。\n` +
            `※ 元の仮納品書・返品伝票は一切消えません。`
        );
        if (!ok) return;

        setIsInvoiceSnapshotBusy(true);
        try {
            await storage.deleteInvoiceCoverWithSnapshots(cover.id);
            delete latestCoverInputRef.current[cover.id];
            // 取消後は日付入力欄と期間札を既定の期間へそろえる（QA id=257 5つ目）
            setCustomPeriodsByCustomer(prev => {
                if (!(cName in prev)) return prev;
                const next = { ...prev };
                delete next[cName];
                return next;
            });
            setPeriodDraftsByCustomer(prev => {
                if (!(cName in prev)) return prev;
                const next = { ...prev };
                delete next[cName];
                return next;
            });
        } catch (err: any) {
            console.error('Failed to cancel latest invoice cover:', err);
            alert(`請求書の取り消しに失敗しました。\n\n詳細: ${err?.message || String(err)}`);
        } finally {
            setIsInvoiceSnapshotBusy(false);
        }
    };

    const handleOpenSavedSnapshot = async (savedCover: Slip) => {
        if (isInvoiceSnapshotBusy) return;
        setIsInvoiceSnapshotBusy(true);
        try {
            const loadedPages = await storage.loadInvoiceSnapshotPages(savedCover);
            if (loadedPages.length === 0) {
                alert('保存済みの請求書控えページが見つかりませんでした。請求書を再作成して保存し直してください。');
                return;
            }
            const { snapshotPages: _legacyPages, ...cleanCover } = savedCover as any;
            const pagesWithIds = loadedPages.map((sp, sIdx) => ({
                ...sp,
                id: sp.id || `${sp.type === 'cover' ? 'site-cover' : sp.type}-${sp.slipNumber || sIdx}-${sIdx}`
            }));
            setForceDisplayPrice(false);
            setPreviewSaveError(null);
            setPrintingSlips([cleanCover as Slip, ...pagesWithIds]);
        } catch (err: any) {
            console.error('Failed to load invoice snapshot:', err);
            alert(`発行済控えの読み込みに失敗しました。\n\n詳細: ${err?.message || String(err)}`);
        } finally {
            setIsInvoiceSnapshotBusy(false);
        }
    };

    const handleExportInvoiceSnapshotFile = useCallback(() => {
        if (rawPrintingSlips.length === 0) return;
        try {
            const first = rawPrintingSlips[0];
            const custLabel = (first.customerName || '請求書').replace(/[\\/:*?"<>|]/g, '_');
            const slipNoLabel = (first.slipNumber || targetMonth).replace(/[\\/:*?"<>|]/g, '_');
            const payload = {
                exportedAt: new Date().toISOString(),
                customerName: first.customerName,
                targetMonth,
                slipNumber: first.slipNumber,
                pages: rawPrintingSlips
            };
            const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(payload, null, 2));
            const a = document.createElement('a');
            a.setAttribute('href', dataStr);
            a.setAttribute('download', `請求書控え_${custLabel}_${slipNoLabel}.json`);
            document.body.appendChild(a);
            a.click();
            a.remove();
        } catch (e) {
            alert('控えファイルの保存に失敗しました。');
        }
    }, [rawPrintingSlips, targetMonth]);

    const handleImportInvoiceSnapshotFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const parsed = JSON.parse(String(ev.target?.result || ''));
                const pages: Slip[] = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.pages) ? parsed.pages : []);
                if (pages.length === 0) {
                    alert('有効な請求書控えデータが見つかりませんでした。');
                    return;
                }
                setForceDisplayPrice(false);
                setPrintingSlips(pages.map((pg, pIdx) => ({
                    ...pg,
                    id: pg.id || `imported-${pg.type}-${pIdx}`,
                    _isImportedSnapshot: true
                } as Slip)));
            } catch (err) {
                alert('控えファイルの読み込みに失敗しました。JSON形式を確認してください。');
            }
        };
        reader.readAsText(file);
        e.target.value = '';
    }, []);

    const handleClose = () => {
        if (isSaving || savingLockRef.current || isInvoiceSnapshotBusy) return;
        if (editingSlipId) {
            if (!window.confirm("編集内容が保存されていませんがよろしいですか？")) {
                return;
            }
            // Reset edit state
            setEditingSlipId(null);
            onUpdateCart([]);
        }
        // 欠品伝票再作成の途中でキャンセルした場合は削除予約をクリア（元の欠品伝票を保持）
        if (reslipToDeleteId) {
            setReslipToDeleteId(null);
        }
        onClose();
    };

    const handleEditSlip = (s: Slip) => {
        if (!s.id) {
            alert('エラー: 伝票IDが見つかりません。伝票履歴から再度アクセスしてください。');
            return;
        }
        setPreEditTab(activeTab); // 編集前のタブを記憶
        setEditingSlipId(s.id);
        const isRet = s.type === 'return';
        const editSiteName = isRet ? formatSiteName(s.constructionName) : (s.constructionName || '');
        setActiveMode(isRet ? 'return' : 'sales'); // 伝票タイプに合わせてモードを切り替え
        setCustomerName(s.customerName);
        setSiteName(editSiteName);
        setOrderingPerson(s.orderingPerson || '');
        setCustomerOrderNumber(s.customerOrderNumber || '');
        setReceivingPerson(s.receivingPerson || '');
        setSlipDate(s.date);
        setOrderDate(s.orderDate || s.date);
        setTime(s.deliveryTime);
        setDest(s.deliveryDestination);
        setNote(s.note || '');
        stashedReturnCartRef.current.clear();
        onUpdateCart(s.items.map(item => ({
            ...item,
            id: `${item.id}__${generateId()}`,
            ...(isRet ? {
                historySiteName: (item as any).historySiteName || normalizeForSearch(formatSiteName(s.constructionName)),
                historyCustomerName: (item as any).historyCustomerName || normalizeForSearch(s.customerName),
                rawSiteName: editSiteName,
                rawCustomerName: s.customerName
            } : {})
        } as any)));
        handleTabChange('create');
    };

    // 欠品伝票(reslip)から出庫伝票を再作成する
    // handleEditSlip と異なり editingSlipId を設定せず新規保存モードで動作し、
    // 保存完了後に元の欠品伝票を自動削除する（reslipToDeleteId 経由）
    const handleRestoreReslip = (s: Slip) => {
        if (!s.id) {
            alert('エラー: 伝票IDが見つかりません。');
            return;
        }
        setActiveMode('sales');
        setCustomerName(s.customerName);
        setSiteName(s.constructionName || '');
        setOrderingPerson(s.orderingPerson || '');
        setCustomerOrderNumber(s.customerOrderNumber || '');
        setReceivingPerson(s.receivingPerson || '');
        // 欠品伝票の日付をそのまま引き継ぐ（再伝票の受注日として）
        setSlipDate(s.date);
        setOrderDate(s.orderDate || s.date);
        setTime(s.deliveryTime);
        setDest(s.deliveryDestination);
        // 備考から "[欠品分再伝票]" タグを除去してセット
        setNote((s.note || '').replace(' [欠品分再伝票]', '').replace('[欠品分再伝票]', '').trim());
        // カートに欠品品目をセット（IDをユニーク化して再利用可能にする。欠品由来の行だけ再計算対象外とするため _isReslipRow を付与）
        onUpdateCart(s.items.map(item => ({
            ...item,
            quantity: item.quantity, // 欠品数（不足数）をそのまま受注数にセット
            deliveredQuantity: undefined, // 出庫数はまだ未確定
            date: s.date,
            orderDate: s.orderDate || s.date,
            id: `${item.id}__${generateId()}`,
            _isReslipRow: true
        } as any)));
        // 保存完了後に元の欠品伝票を削除するよう予約
        setReslipToDeleteId(s.id);
        handleTabChange('create');
    };

    const customerHierarchy = useMemo(() => {
        const map = new Map<string, Map<string, Slip[]>>();
        const keywords = historySearchQuery.toLowerCase().trim().split(/[\s\u3000]+/).filter(k => k.length > 0);
        const [y, m] = targetMonth.split('-').map(Number);

        // Filter logic: Check customer/site name (including renamed canonical customer name) OR item details
        const matches = (s: Slip) => {
            if (keywords.length === 0) return true;
            const canonicalCustName = (findCustomerForSlip(s)?.name || '').toLowerCase();
            return keywords.every(q => {
                const metaMatch =
                    s.customerName.toLowerCase().includes(q) ||
                    canonicalCustName.includes(q) ||
                    (s.constructionName || '').toLowerCase().includes(q);
                if (metaMatch) return true;
                // Check items
                return s.items.some(i =>
                    i.name.toLowerCase().includes(q) ||
                    (i.model || '').toLowerCase().includes(q) ||
                    (i.dimensions || '').toLowerCase().includes(q)
                );
            });
        };

        // 顧客ごとの有効集計期間をキャッシュ（発行処理と同一ロジックを使用・No.124）
        const periodCache = new Map<string, { start: string; end: string }>();
        const getPeriodForCustomer = (canonicalCustomerName: string, customerObj?: Customer) => {
            const cached = periodCache.get(canonicalCustomerName);
            if (cached) return cached;
            const custGlobalCovers = slips.filter(cs =>
                cs.type === 'cover' &&
                cs.constructionName === '全現場一括集計' &&
                isSlipMatchingCustomer(cs, canonicalCustomerName, customerObj)
            );
            const resolved = resolveCustomerBillingPeriod({
                targetMonth,
                closingDay: customerObj?.closingDay || 99,
                customerGlobalCovers: custGlobalCovers,
                customPeriod: customPeriodsByCustomer[canonicalCustomerName] || null
            });
            const p = { start: resolved.start, end: resolved.end };
            periodCache.set(canonicalCustomerName, p);
            return p;
        };

        archivedSlips.filter(s => matches(s)).forEach(s => {
            const customer = findCustomerForSlip(s);
            const canonicalCustomerName = customer?.name || s.customerName;
            const { start, end } = getPeriodForCustomer(canonicalCustomerName, customer);

            const hasItems = Array.isArray(s.items) && s.items.length > 0;
            const periodItems = s.type === 'return'
                ? ((s.date >= start && s.date <= end) ? (s.items || []) : [])
                : (hasItems
                    ? s.items.filter(i => {
                        const effDate = i.date || s.date;
                        return effDate >= start && effDate <= end;
                    })
                    : []);
            const isInPeriod = s.type === 'return'
                ? (s.date >= start && s.date <= end)
                : (hasItems ? periodItems.length > 0 : (s.date >= start && s.date <= end));
            if (isInPeriod) {
                const periodAmount = (s.type === 'provisional' && hasItems && periodItems.length !== s.items.length)
                    ? periodItems.reduce((acc, i) => acc + ((i.appliedPrice || 0) * (i.deliveredQuantity ?? i.quantity)), 0)
                    : (s.totalAmount || 0);
                const slipWithPeriodAmt = (periodAmount !== (s.totalAmount || 0))
                    ? ({ ...s, _periodAmount: periodAmount } as Slip)
                    : s;
                if (!map.has(canonicalCustomerName)) map.set(canonicalCustomerName, new Map());
                const siteMap = map.get(canonicalCustomerName)!;
                const currentSiteKey = s.constructionName || '一般・共通';
                if (!siteMap.has(currentSiteKey)) siteMap.set(currentSiteKey, []);
                siteMap.get(currentSiteKey)!.push(slipWithPeriodAmt);
            } else {
                // 通常の締め期間内に伝票があるが現在の表示期間外（発行済など）に隠れている場合も顧客カードを表示し、1行案内を出せるようにする（QA id=252 7つ目）
                const regularBase = getBillingPeriod(targetMonth, customer?.closingDay || 99);
                const isInRegularBase = s.type === 'return'
                    ? (s.date >= regularBase.start && s.date <= regularBase.end)
                    : (hasItems
                        ? s.items.some(i => { const eff = i.date || s.date; return eff >= regularBase.start && eff <= regularBase.end; })
                        : (s.date >= regularBase.start && s.date <= regularBase.end));
                if (isInRegularBase && !map.has(canonicalCustomerName)) {
                    map.set(canonicalCustomerName, new Map());
                }
            }
        });

        // 対象月に終了する保存済み表紙を持つ顧客、または任意期間を指定中の顧客は、対象期間内の伝票が0件でも一覧へ残す（控え・取消・期間解除を操作可能にするため）
        const matchesCustomerKeywords = (name: string) =>
            keywords.length === 0 || keywords.every(q => name.toLowerCase().includes(q));

        slips.forEach(s => {
            if (s.type !== 'cover' || s.constructionName !== '全現場一括集計') return;
            const p = getCoverPeriod(s);
            if (!p || !p.end.startsWith(targetMonth)) return;
            const customer = findCustomerForSlip(s);
            const canonicalCustomerName = customer?.name || s.customerName;
            if (!map.has(canonicalCustomerName) && matchesCustomerKeywords(canonicalCustomerName)) {
                map.set(canonicalCustomerName, new Map());
            }
        });

        Object.keys(customPeriodsByCustomer).forEach(custName => {
            if (!map.has(custName) && matchesCustomerKeywords(custName)) {
                map.set(custName, new Map());
            }
        });

        // 顧客名を昇順でソートし、さらに各現場内の伝票を「日付が新しい順（降順）」でソート
        return Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([cName, siteMap]) => {
                // 現場内の伝票リストをソート
                const sortedSiteEntries = Array.from(siteMap.entries()).map(([sName, slipList]) => {
                    const sortedList = [...slipList].sort((a, b) => {
                        // 1. 日付で比較 (新しい順)
                        if (a.date !== b.date) return b.date.localeCompare(a.date);
                        // 2. 日付が同じなら伝票番号で比較 (大きい順)
                        return (b.slipNumber || '').localeCompare(a.slipNumber || '');
                    });
                    return [sName, sortedList] as [string, Slip[]];
                });
                return [cName, new Map(sortedSiteEntries)] as [string, Map<string, Slip[]>];
            });
    }, [archivedSlips, slips, historySearchQuery, targetMonth, customers, customPeriodsByCustomer]);

    const tabs = editingSlipId
        ? [{ id: 'create', label: '仮納品書の修正', icon: Edit3 }, { id: 'history', label: '納品・請求履歴', icon: History }]
        : initialTab === 'history'
            ? [{ id: 'history', label: '納品・請求履歴', icon: History }]
            : [
                { id: 'create', label: '1. 出庫・返品作成', icon: Edit2 },
                { id: 'pending', label: `2. 出庫待ち (${pendingOutbounds.length})`, icon: Clock },
                { id: 'reslip', label: `3. 欠品・未納分 (${reslips.length})`, icon: AlertTriangle }
            ];

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            {recalcModal && (
                <div
                    className="fixed inset-0 z-[130] bg-slate-900/75 flex items-center justify-center p-4"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) {
                            e.preventDefault();
                            recalcFrameRef.current?.focus();
                        }
                    }}
                >
                    <div
                        ref={recalcFrameRef}
                        tabIndex={-1}
                        role="dialog"
                        aria-modal="true"
                        aria-label="単価の再計算確認"
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.preventDefault();
                                setRecalcModal(null);
                                return;
                            }
                            if (e.key === 'Tab') {
                                const frame = recalcFrameRef.current;
                                if (!frame) return;
                                const focusables = Array.from(
                                    frame.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')
                                ).filter(el => el.offsetParent !== null);
                                if (focusables.length === 0) {
                                    e.preventDefault();
                                    frame.focus();
                                    return;
                                }
                                const first = focusables[0];
                                const last = focusables[focusables.length - 1];
                                if (e.shiftKey) {
                                    if (document.activeElement === frame || document.activeElement === first) {
                                        e.preventDefault();
                                        last.focus();
                                    }
                                } else {
                                    if (document.activeElement === last) {
                                        e.preventDefault();
                                        first.focus();
                                    }
                                }
                            }
                        }}
                        className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden focus:outline-none"
                    >
                        <div className="p-5 border-b bg-blue-50/70 flex justify-between items-center">
                            <div>
                                <h3 className="font-black text-slate-900 text-base">
                                    {recalcModal.reason === 'customer_change'
                                        ? '顧客が変更されました — 単価を再計算しますか？'
                                        : recalcModal.reason === 'site_change'
                                            ? '現場が変更されました — 単価を再計算しますか？'
                                            : recalcModal.reason === 'open_check'
                                                ? 'カート内の単価が現在の顧客・現場と異なります — 再計算しますか？'
                                                : recalcModal.reason === 'return_to_sales'
                                                    ? '通常出庫へ戻りました — 現在の顧客・現場の単価を再計算しますか？'
                                                    : recalcModal.reason === 'save_check'
                                                        ? '保存前の単価確認 — 現在の顧客・現場の単価を反映しますか？'
                                                        : '単価の再計算確認'}
                                </h3>
                                <p className="text-xs text-slate-600 font-bold mt-0.5">
                                    対象: {recalcModal.targetCustomer || '未選択'} / 現場: {recalcModal.targetSite || '共通'}（変更候補 全 {recalcModal.rows.length} 件）
                                </p>
                                {recalcModal.reason === 'save_check' && (
                                    <p className="text-xs text-amber-800 bg-amber-100/80 border border-amber-200 rounded-lg px-2.5 py-1 font-black mt-1.5 inline-block">
                                        ※ まだ保存していません。選んだ後に、もう一度「出庫伝票を保存」を押してください。
                                    </p>
                                )}
                            </div>
                            <button type="button" aria-label="閉じる" onClick={() => setRecalcModal(null)} className="p-2 hover:bg-slate-200 rounded-xl">
                                <X size={18} />
                            </button>
                        </div>
                        <div className="px-5 py-2.5 bg-slate-50 border-b flex items-center justify-between text-xs">
                            <span className="text-slate-500 font-bold">
                                チェックを入れた行だけ単価を更新します（見積・手打ち単価は保持できます）
                            </span>
                            <div className="flex gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setRecalcModal(prev => prev ? { ...prev, rows: prev.rows.map(r => ({ ...r, selected: true })) } : null)}
                                    className="px-2.5 py-1 bg-white border rounded-lg font-bold text-blue-600 hover:bg-blue-50"
                                >
                                    すべて選択
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRecalcModal(prev => prev ? { ...prev, rows: prev.rows.map(r => ({ ...r, selected: false })) } : null)}
                                    className="px-2.5 py-1 bg-white border rounded-lg font-bold text-slate-600 hover:bg-slate-100"
                                >
                                    すべて解除
                                </button>
                            </div>
                        </div>
                        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-5">
                            {recalcModal.rows.map((r) => (
                                <label key={r.itemId} className="py-3 flex items-center gap-3 cursor-pointer hover:bg-slate-50/70">
                                    <input
                                        type="checkbox"
                                        checked={r.selected}
                                        onChange={() => setRecalcModal(prev => prev ? {
                                            ...prev,
                                            rows: prev.rows.map(row => row.itemId === r.itemId ? { ...row, selected: !row.selected } : row)
                                        } : null)}
                                        className="w-4 h-4 rounded accent-blue-600 shrink-0"
                                    />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-[11px] font-mono text-slate-400">#{r.cartIndex + 1}</span>
                                            <span className="font-bold text-sm text-slate-900 truncate">{r.name}</span>
                                            {r.isLocked && (
                                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 shrink-0">見積・手打ち</span>
                                            )}
                                            {r.isZeroMaster && (
                                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 shrink-0">標準の売値なし</span>
                                            )}
                                        </div>
                                        {(r.model || r.dimensions) && (
                                            <div className="text-[11px] text-slate-500 font-mono truncate">{[r.model, r.dimensions].filter(Boolean).join(' ')}</div>
                                        )}
                                    </div>
                                    <div className="text-right shrink-0 font-mono text-xs font-black">
                                        <span className="text-slate-400">¥{r.oldPrice.toLocaleString()}</span>
                                        <span className="mx-1.5 text-slate-300">→</span>
                                        <span className={r.isZeroMaster ? 'text-rose-600' : 'text-blue-700'}>¥{r.newPrice.toLocaleString()}</span>
                                    </div>
                                </label>
                            ))}
                        </div>
                        <div className="p-4 border-t bg-slate-50 flex gap-3">
                            <button
                                type="button"
                                onClick={handleDismissRecalcModal}
                                className="flex-1 py-3 rounded-2xl border bg-white font-black text-xs text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            >
                                元の単価のまま維持
                            </button>
                            <button
                                type="button"
                                onClick={handleApplyRecalcModal}
                                disabled={recalcModal.rows.every(r => !r.selected)}
                                className="flex-1 py-3 rounded-2xl bg-blue-600 text-white font-black text-xs hover:bg-blue-700 disabled:bg-slate-300"
                            >
                                選択した {recalcModal.rows.filter(r => r.selected).length} 件の単価を反映
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {deletingSlipId && (
                <div className="fixed inset-0 z-[120] bg-slate-900/80 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 flex flex-col gap-4">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
                                <Trash2 size={18} className="text-rose-600" />
                            </div>
                            <div>
                                <p className="font-black text-slate-900">伝票の削除</p>
                                <p className="text-xs text-slate-500 mt-0.5">この伝票を完全に削除します。元に戻せません。</p>
                            </div>
                        </div>
                        <div className="flex gap-3 mt-2">
                            <button onClick={() => setDeletingSlipId(null)} className="flex-1 py-2.5 rounded-xl border font-bold text-sm text-slate-600 hover:bg-slate-50 transition-colors">キャンセル</button>
                            <button onClick={async () => { await storage.deleteSlip(deletingSlipId); setDeletingSlipId(null); }} className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white font-black text-sm hover:bg-rose-700 active:scale-95 transition-all">削除する</button>
                        </div>
                    </div>
                </div>
            )}
            {confirmingOutbound && (
                <div className="fixed inset-0 z-[110] bg-slate-900/80 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="p-4 border-b bg-slate-50 font-bold flex justify-between items-center"><h3>出庫実数の確定 (No. {confirmingOutbound.slipNumber})</h3><button disabled={isSaving} onClick={() => { if (isSaving || savingLockRef.current) return; setConfirmingOutbound(null); setIssuerName(''); }} className="disabled:opacity-40"><X /></button></div>
                        <div className="p-6 overflow-y-auto space-y-4">
                            <table className="w-full text-sm">
                                <thead><tr className="border-b text-slate-400 text-xs"><th className="text-left pb-2">品名 / 規格</th><th className="w-20 pb-2 text-center">受注数</th><th className="w-28 pb-2 text-center">出庫確定数</th></tr></thead>
                                <tbody className="divide-y">{confirmingOutbound.items.map((i, idx) => {
                                    const key = `${i.id}-${idx}`;
                                    const actual = actualQuantities[key] ?? i.quantity;
                                    const isOver = actual > i.quantity;
                                    const isNegative = actual < 0;
                                    return (
                                        <tr key={key} className={isOver || isNegative ? 'bg-rose-50/30' : ''}>
                                            <td className="py-3">
                                                <div className="font-bold flex items-center gap-2 flex-wrap">
                                                    <span>{i.name}</span>
                                                    {(i.appliedPrice ?? 0) <= 0 && !(i.name || '').includes('【調整品目】') && (
                                                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">⚠️ 単価 ¥0</span>
                                                    )}
                                                    {(i.costPrice || 0) > 0 && (i.appliedPrice ?? 0) > 0 && (i.appliedPrice ?? 0) < (i.costPrice || 0) && !(i.name || '').includes('【調整品目】') && (
                                                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-rose-700 border border-rose-300">⚠️ 原価割れ (仕入 ¥{(i.costPrice || 0).toLocaleString()})</span>
                                                    )}
                                                </div>
                                                <div className="text-xs text-slate-600 font-bold font-mono tracking-tight">{i.model} {i.dimensions} <span className="text-slate-400 ml-1">(単価: ¥{(i.appliedPrice ?? 0).toLocaleString()})</span></div>
                                            </td>
                                            <td className="text-center font-bold text-slate-400">{i.quantity}</td>
                                            <td>
                                                <div className="flex flex-col items-center">
                                                    <input
                                                        type="number"
                                                        value={actual}
                                                        onChange={e => setActualQuantities({ ...actualQuantities, [key]: parseInt(e.target.value) || 0 })}
                                                        onWheel={e => (e.target as HTMLElement).blur()}
                                                        className={`w-full border-2 rounded-xl py-2 text-center font-black text-lg outline-none transition-all no-spin-buttons ${isOver || isNegative ? 'border-rose-500 bg-white text-rose-600' : 'border-slate-100 bg-slate-50 text-blue-600 focus:border-blue-400'}`}
                                                    />
                                                    {isOver && <span className="text-[9px] text-rose-500 font-black mt-1">受注数を超過！</span>}
                                                    {isNegative && <span className="text-[9px] text-rose-500 font-black mt-1">マイナスは入力不可！</span>}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}</tbody>
                            </table>
                        </div>
                        <div className="p-4 border-t space-y-3">
                            <div>
                                <label className="block text-xs font-black text-slate-600 mb-1">出庫担当者名 <span className="text-rose-500">*必須</span></label>
                                <input
                                    type="text"
                                    value={issuerName}
                                    onChange={e => setIssuerName(e.target.value)}
                                    placeholder="担当者名を入力..."
                                    className="w-full border-2 rounded-xl px-3 py-2 font-bold text-sm outline-none focus:border-blue-400 transition-colors"
                                    onKeyDown={e => e.key === 'Enter' && handleConfirmDelivery()}
                                />
                            </div>
                            <div className="flex justify-end gap-3">
                                <button onClick={() => { setConfirmingOutbound(null); setIssuerName(''); }} disabled={isSaving} className="px-4 py-2 text-sm font-bold text-slate-500 hover:bg-slate-100 rounded-lg disabled:opacity-40">キャンセル</button>
                                <button onClick={handleConfirmDelivery} disabled={isSaving || !issuerName.trim()} className="bg-blue-600 text-white px-8 py-2.5 rounded-xl font-bold shadow-lg active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2">
                                    {isSaving && <Loader2 className="animate-spin" size={18} />}
                                    {isSaving ? '処理中...' : '数量を確定して仮納品書発行'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {printingSlips.length > 0 && (
                <>
                    <style>{`
                        @media print {
                            /* Hide the entire app */
                            body > #root { display: none !important; }
                            
                            /* Show only the portal */
                            #slip-print-portal { display: block !important; }
                            
                            html, body {
                                margin: 0 !important;
                                padding: 0 !important;
                                width: 100% !important;
                                height: auto !important;
                                overflow: visible !important;
                                background: white !important;
                            }
                            
                            @page {
                                size: A4;
                                margin: 0;
                            }
                            
                            .slip-print-page {
                                width: 210mm;
                                height: 297mm;
                                page-break-after: always;
                                break-after: page;
                                overflow: hidden;
                                margin: 0;
                                padding: 0;
                                background: white;
                            }
                            
                            .slip-print-page:last-child {
                                page-break-after: auto;
                                break-after: auto;
                            }
                            
                            * {
                                -webkit-print-color-adjust: exact !important;
                                print-color-adjust: exact !important;
                            }
                        }
                        
                        @media screen {
                            #slip-print-portal { display: none !important; }
                        }
                    `}</style>

                    {/* Screen preview version */}
                    <div className="print-preview-screen fixed inset-0 z-[300] bg-slate-900 overflow-auto flex flex-col items-center">
                        <div className="w-full sticky top-0 z-[120] bg-slate-800/90 p-4 flex justify-between items-center shadow-xl">
                            <div className="flex items-center gap-6">
                                <button onClick={() => { setForceDisplayPrice(false); setPreviewSaveError(null); setPrintingSlips([]); }} className="bg-white/10 text-white px-4 py-2 rounded-lg font-bold hover:bg-white/20 transition-colors">閉じる</button>
                            </div>
                            <div className="flex items-center gap-4">
                                {printingSlips.some(s => s.type === 'provisional' || s.type === 'reslip' || s.type === 'outbound') && (
                                    <label className="flex items-center gap-2 px-4 py-2 bg-slate-700/50 rounded-lg border border-slate-600 cursor-pointer hover:bg-slate-700 transition-colors">
                                        <input type="checkbox" checked={forceDisplayPrice} onChange={e => setForceDisplayPrice(e.target.checked)} className="w-4 h-4 rounded border-slate-500 text-emerald-600 focus:ring-emerald-500 bg-slate-800" />
                                        <span className="text-xs font-bold text-white whitespace-nowrap">金額を表示して印刷</span>
                                    </label>
                                )}
                                <div className="flex items-center gap-1 bg-slate-700/50 px-2 py-1.5 rounded-lg border border-slate-600">
                                    <button onClick={() => setPreviewScale(s => Math.max(0.3, s - 0.1))} className="p-1 hover:bg-slate-600 rounded text-white transition-colors"><Minus size={16} /></button>
                                    <span className="text-xs font-mono font-bold text-white w-12 text-center">{Math.round(previewScale * 100)}%</span>
                                    <button onClick={() => setPreviewScale(s => Math.min(3.0, s + 0.1))} className="p-1 hover:bg-slate-600 rounded text-white transition-colors"><Plus size={16} /></button>
                                </div>
                                {printingSlips.some(s => s.type === 'cover' || s.type === 'invoice') && (
                                    <button onClick={handleExportInvoiceSnapshotFile} className="bg-amber-500 hover:bg-amber-600 text-white px-4 py-2.5 rounded-lg font-bold flex items-center gap-1.5 shadow-lg active:scale-95 transition-all text-xs" title="現在表示している請求書一式を控えファイル(JSON)としてPCに保存">
                                        <Save size={16} /> 控えをPC保存
                                    </button>
                                )}
                                <button onClick={() => window.print()} className="bg-emerald-600 text-white px-8 py-2.5 rounded-lg font-bold flex items-center gap-2 shadow-lg active:scale-95 transition-all"><Printer size={18} /> 印刷を開始</button>
                            </div>
                        </div>
                        {previewSaveError && (
                            <div className="w-full sticky top-[72px] z-[119] bg-rose-600 text-white px-6 py-3 flex items-center justify-between gap-4 shadow-lg">
                                <div className="flex items-center gap-2 text-xs font-bold">
                                    <AlertTriangle size={16} className="shrink-0" />
                                    <span>{previewSaveError}</span>
                                </div>
                                <button
                                    onClick={() => setPreviewSaveError(null)}
                                    className="text-white/80 hover:text-white text-xs font-black px-2 py-1 rounded bg-white/10 shrink-0"
                                >
                                    閉じる
                                </button>
                            </div>
                        )}
                        <div className="flex-grow w-full overflow-auto bg-slate-900 relative">
                            <div className="flex flex-col items-center py-8 origin-top min-h-full" style={{ minWidth: `calc(210mm * ${previewScale} + 64px)` }}>
                                <div className="flex flex-col items-center gap-8 origin-top" style={{ transform: `scale(${previewScale})` }}>
                                    {printingSlips.map((slip, idx) => (
                                        <div key={slip.id || idx} className="bg-white shadow-2xl shrink-0" style={{ width: '210mm', height: '297mm', overflow: 'hidden' }}>
                                            <SlipPage
                                                slip={slip}
                                                pageNum={idx + 1}
                                                totalPages={printingSlips.length}
                                                forceDisplayPrice={forceDisplayPrice}
                                                settings={settings}
                                                pricingRules={pricingRules}
                                                onUpdateSlip={async (updates) => {
                                                    if (updates.date !== undefined && !/^20\d{2}-\d{2}-\d{2}$/.test(updates.date)) return;
                                                    if (updates.orderDate !== undefined && !/^20\d{2}-\d{2}-\d{2}$/.test(updates.orderDate)) return;

                                                    const normalizeGroupId = (id?: string | null) =>
                                                        id ? id.replace(/-pg\d+$/, '').replace(/^((?:delivery|invoice)-.+)-\d+$/, '$1') : null;
                                                    const baseId = slip.id ? slip.id.replace(/-pg\d+$/, '') : null;
                                                    const groupId = normalizeGroupId(slip.id);
                                                    const prevSlipDate = slip.date;
                                                    const prevOrderDate = slip.orderDate;

                                                    setPrintingSlips(prev => prev.map((s, i) => {
                                                        const sGroupId = normalizeGroupId(s.id);
                                                        const isSameSlip = groupId ? (sGroupId === groupId) : (i === idx);
                                                        if (!isSameSlip) return s;

                                                        // 納品明細書(delivery)・請求明細書(invoice)では右上の発行日・納品日を変えても各明細行の納品日・受注日は書き換えない
                                                        const isStatementPage = s.type === 'delivery' || s.type === 'invoice';
                                                        const nextItems = (s.type !== 'cover' && !isStatementPage && s.items && (updates.date !== undefined || updates.orderDate !== undefined))
                                                            ? s.items.map(it => ({
                                                                ...it,
                                                                ...(updates.date !== undefined ? {
                                                                    date: (s.type === 'provisional' && it.date && prevSlipDate && it.date !== prevSlipDate) ? it.date : updates.date
                                                                } : {}),
                                                                ...(updates.orderDate !== undefined ? {
                                                                    orderDate: (it.orderDate && prevOrderDate && it.orderDate !== prevOrderDate) ? it.orderDate : updates.orderDate
                                                                } : {})
                                                            }))
                                                            : s.items;

                                                        const next = { ...s, ...updates, ...(nextItems ? { items: nextItems } : {}) };
                                                        if (s.type === 'cover') {
                                                            const liveCover = !(s as any)._isImportedSnapshot
                                                                ? (slips.find(lc => lc.id === baseId) || slips.find(lc => lc.type === 'cover' && ((s.customerId && lc.customerId === s.customerId) || lc.customerName === s.customerName || normalizeForSearch(lc.customerName || '') === normalizeForSearch(s.customerName || '')) && lc.constructionName === '全現場一括集計' && lc.slipNumber === s.slipNumber))
                                                                : undefined;
                                                            const p = next.previousBillingAmount || 0;
                                                            const r = next.paymentReceived || 0;
                                                            const cf = p - r;
                                                            const sales = liveCover?.totalAmount ?? next.totalAmount ?? 0;
                                                            const tax = liveCover?.taxAmount ?? Math.round(sales * 0.1);
                                                            next.totalAmount = sales;
                                                            next.taxAmount = tax;
                                                            if (liveCover?.siteSummaries) {
                                                                next.siteSummaries = liveCover.siteSummaries;
                                                            }
                                                            next.carriedForwardAmount = cf;
                                                            next.grandTotal = cf + sales + tax;
                                                        }
                                                        return next;
                                                    }));

                                                    if ((slip as any)._isImportedSnapshot) return;

                                                    const isVirtualInvoiceDoc = baseId ? (baseId.startsWith('delivery-') || baseId.startsWith('invoice-') || baseId.startsWith('site-cover-') || baseId.startsWith('imported-')) : false;
                                                    if (baseId && baseId.length > 5 && !isVirtualInvoiceDoc) {
                                                        let dbUpdates: Partial<Slip> = { ...updates };
                                                        if (slip.type !== 'cover' && (updates.date !== undefined || updates.orderDate !== undefined)) {
                                                            const fullSlip = slips.find(sl => sl.id === baseId) || slip;
                                                            const fullPrevDate = fullSlip.date;
                                                            const fullPrevOrderDate = fullSlip.orderDate;
                                                            if (fullSlip.items) {
                                                                dbUpdates.items = fullSlip.items.map(it => ({
                                                                    ...it,
                                                                    ...(updates.date !== undefined ? {
                                                                        date: (fullSlip.type === 'provisional' && it.date && fullPrevDate && it.date !== fullPrevDate) ? it.date : updates.date
                                                                    } : {}),
                                                                    ...(updates.orderDate !== undefined ? {
                                                                        orderDate: (it.orderDate && fullPrevOrderDate && it.orderDate !== fullPrevOrderDate) ? it.orderDate : updates.orderDate
                                                                    } : {})
                                                                }));
                                                            }
                                                        }
                                                        if (slip.type === 'cover') {
                                                            lastCoverLocalEditRef.current = Date.now();
                                                            const rawCover = rawPrintingSlips.find(s => s.type === 'cover' && (s.id === baseId || s.slipNumber === slip.slipNumber));
                                                            const latestCover = slips.find(s => s.id === baseId) || slips.find(s => s.type === 'cover' && ((slip.customerId && s.customerId === slip.customerId) || s.customerName === slip.customerName || normalizeForSearch(s.customerName || '') === normalizeForSearch(slip.customerName || '')) && s.constructionName === '全現場一括集計' && s.slipNumber === slip.slipNumber);
                                                            const baseCover = latestCover || rawCover || slip;
                                                            const rawTracked = latestCoverInputRef.current[baseId];
                                                            // 取消後の再作成や別端末での再作成時は createdAt が変わるため、古い表紙の入力キャッシュを引き継がない（QA id=252 3つ目）
                                                            const prevTracked = (rawTracked && rawTracked.createdAt === baseCover.createdAt) ? rawTracked : {};
                                                            const p = (updates.previousBillingAmount !== undefined)
                                                                ? updates.previousBillingAmount
                                                                : (prevTracked.prev !== undefined ? prevTracked.prev : (baseCover.previousBillingAmount || 0));
                                                            const r = (updates.paymentReceived !== undefined)
                                                                ? updates.paymentReceived
                                                                : (prevTracked.pay !== undefined ? prevTracked.pay : (baseCover.paymentReceived || 0));
                                                            latestCoverInputRef.current[baseId] = { prev: p, pay: r, createdAt: baseCover.createdAt };
                                                            const cf = p - r;
                                                            const sales = baseCover.totalAmount ?? slip.totalAmount ?? 0;
                                                            const tax = baseCover.taxAmount ?? Math.round(sales * 0.1);
                                                            const fullSiteSummaries = baseCover.siteSummaries || rawCover?.siteSummaries || slip.siteSummaries;
                                                            dbUpdates = {
                                                                ...updates,
                                                                totalAmount: sales,
                                                                taxAmount: tax,
                                                                ...(fullSiteSummaries ? { siteSummaries: fullSiteSummaries } : {}),
                                                                previousBillingAmount: p,
                                                                paymentReceived: r,
                                                                carriedForwardAmount: cf,
                                                                grandTotal: cf + sales + tax
                                                            };
                                                            const { coverPageNum: _cp, coverTotalPages: _ct, _isImportedSnapshot: _imp, snapshotPages: _sp, ...cleanBaseCover } = baseCover as any;
                                                            try {
                                                                await storage.updateInvoiceCoverFields(baseId, dbUpdates, {
                                                                    ...cleanBaseCover,
                                                                    id: baseId
                                                                });
                                                                setPreviewSaveError(null);
                                                            } catch (err: any) {
                                                                console.error('Failed to save invoice cover update:', err);
                                                                setPreviewSaveError(`請求書表紙の保存に失敗しました（通信状態や権限を確認してください）: ${err?.message || String(err)}`);
                                                            }
                                                        } else {
                                                            try {
                                                                await storage.updateSlip(baseId, dbUpdates);
                                                                setPreviewSaveError(null);
                                                            } catch (err: any) {
                                                                console.error('Failed to save slip update:', err);
                                                                setPreviewSaveError(`伝票の保存に失敗しました: ${err?.message || String(err)}`);
                                                            }
                                                        }
                                                    }
                                                }}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Print-only version - rendered directly to body via Portal */}
                    {typeof document !== 'undefined' && ReactDOM.createPortal(
                        <div id="slip-print-portal">
                            {printingSlips.map((s, i) => (
                                <div key={`print-${s.id || i}`} className="slip-print-page">
                                    <SlipPage slip={s} pageNum={i + 1} totalPages={printingSlips.length} forceDisplayPrice={forceDisplayPrice} settings={settings} pricingRules={pricingRules} />
                                </div>
                            ))}
                        </div>,
                        document.body
                    )}
                </>
            )}
            <div inert={Boolean(recalcModal)} className="bg-white rounded-[3rem] shadow-2xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden">
                <div className="p-6 border-b flex justify-between items-center bg-slate-50/50">
                    <div className="flex items-center gap-4">
                        <div className={`w-12 h-12 ${initialTab === 'history' ? 'bg-emerald-100 text-emerald-600' : 'bg-blue-100 text-blue-600'} rounded-2xl flex items-center justify-center shadow-sm`}>
                            {initialTab === 'history' ? <History size={24} /> : <FileOutput size={24} />}
                        </div>
                        <div>
                            <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                                {initialTab === 'history' ? '伝票・請求履歴管理' : (editingSlipId ? (activeMode === 'return' ? '返品伝票の修正中' : '出庫伝票の修正中') : '現場出庫・返品処理')}
                            </h2>
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">
                                {initialTab === 'history' ? 'Invoice & Records Management' : (editingSlipId ? 'Modifying Existing Slip' : 'Active Shipping Operations')}
                            </p>
                        </div>
                    </div>
                    {initialTab === 'create' && !editingSlipId && (
                        <div className="flex bg-slate-100 p-1 rounded-xl mr-4 shrink-0">
                            <button onClick={() => setActiveMode('sales')} className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${activeMode === 'sales' ? 'bg-white shadow text-blue-600' : 'text-slate-400 hover:text-slate-600'}`}>通常出庫</button>
                            <button onClick={() => setActiveMode('return')} className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${activeMode === 'return' ? 'bg-white shadow text-rose-600' : 'text-slate-400 hover:text-slate-600'}`}>返品処理</button>
                        </div>
                    )}
                    <button onClick={handleClose} className="p-3 hover:bg-slate-200 rounded-2xl transition-all"><X size={24} /></button>
                </div>
                {!editingSlipId && (
                    <div className="flex border-b bg-white overflow-hidden">
                        {tabs.map(tab => (
                            <button key={tab.id} onClick={() => handleTabChange(tab.id as any)} className={`flex-1 py-4 flex items-center justify-center gap-2 text-sm font-black border-b-4 transition-all ${activeTab === tab.id ? 'border-slate-900 text-slate-900 bg-slate-50' : 'border-transparent text-slate-400 hover:bg-slate-50/50'}`}>
                                <tab.icon size={16} /> {tab.label}
                            </button>
                        ))}
                    </div>
                )}
                <div className="flex-grow overflow-hidden flex flex-col bg-slate-100 p-8 overflow-y-auto">
                    {activeTab === 'create' ? (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
                            <div className="lg:col-span-2 space-y-4">
                                <div className="bg-white p-8 rounded-[2.5rem] border shadow-sm space-y-6">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="relative"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">顧客名 <span className="text-rose-500">*</span></label><input value={customerName} onChange={e => { setCustomerName(e.target.value); setShowSuggestions(true); }} onBlur={e => { setShowSuggestions(false); if (justPickedCustomerRef.current) { justPickedCustomerRef.current = false; return; } const isGoingToSave = pendingSaveClickRef.current || Boolean((e.relatedTarget as HTMLElement | null)?.closest?.('[data-save-slip-btn="true"]')); if (isGoingToSave) pendingSaveClickRef.current = false; promptRecalcIfScopeChanged(e.target.value, siteName, isGoingToSave ? 'save_check' : 'customer_change'); }} className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold focus:ring-2 focus:ring-blue-500" placeholder="顧客を検索" />{showSuggestions && filteredSuggestions.length > 0 && (<div className="absolute z-10 w-full bg-white border shadow-lg rounded-2xl mt-1 overflow-hidden">{filteredSuggestions.map(c => <div key={c.id} onMouseDown={() => { justPickedCustomerRef.current = true; setCustomerName(c.name); setShowSuggestions(false); promptRecalcIfScopeChanged(c.name, siteName, 'customer_change'); }} className="p-4 hover:bg-blue-50 cursor-pointer text-sm font-bold border-b last:border-0">{c.name}</div>)}</div>)}</div>
                                        <div className="relative">
                                            <label className={`text-[10px] font-black uppercase tracking-widest mb-1 block ${activeMode === 'return' ? 'text-rose-500' : 'text-slate-400'}`}>
                                                現場名 {activeMode === 'return' && <span className="text-rose-500 normal-case font-bold">（返品時は必ず選択）</span>}
                                            </label>
                                            <div className="relative">
                                                <Search size={14} className={`absolute left-3 top-1/2 -translate-y-1/2 ${activeMode === 'return' ? 'text-rose-400' : 'text-slate-300'} pointer-events-none`} />
                                                <input 
                                                    value={siteName} 
                                                    onChange={e => { setSiteName(e.target.value); setShowSiteSuggestions(true); }} 
                                                    onFocus={() => setShowSiteSuggestions(true)}
                                                    onBlur={e => {
                                                        setShowSiteSuggestions(false);
                                                        if (justPickedSiteRef.current) {
                                                            justPickedSiteRef.current = false;
                                                            return;
                                                        }
                                                        const isGoingToSave = pendingSaveClickRef.current || Boolean((e.relatedTarget as HTMLElement | null)?.closest?.('[data-save-slip-btn="true"]'));
                                                        if (isGoingToSave) pendingSaveClickRef.current = false;
                                                        promptRecalcIfScopeChanged(customerName, e.target.value, isGoingToSave ? 'save_check' : 'site_change');
                                                    }}
                                                    className={`w-full pl-8 pr-4 py-3 bg-slate-50 border-2 rounded-2xl font-bold focus:outline-none transition-all ${activeMode === 'return' ? 'border-rose-200 focus:ring-2 focus:ring-rose-400 focus:border-rose-400' : 'border-slate-200 focus:ring-2 focus:ring-blue-500'}`}
                                                    placeholder={activeMode === 'return' ? "現場名を検索・選択..." : "一般・共通"} 
                                                />
                                            </div>
                                            {showSiteSuggestions && (
                                                <div className="absolute z-20 w-full bg-white border-2 border-rose-100 shadow-xl rounded-2xl mt-1 max-h-60 overflow-y-auto">
                                                    {filteredSiteSuggestions.length > 0 ? (
                                                        <>
                                                            <div className="px-3 py-1.5 bg-rose-50 border-b border-rose-100">
                                                                <span className="text-[9px] font-black text-rose-400 uppercase tracking-widest">
                                                                    納品履歴のある現場 ({filteredSiteSuggestions.length}件)
                                                                </span>
                                                            </div>
                                                            {filteredSiteSuggestions.map(s => {
                                                                const targetCust = findCustomerByName(customerName);
                                                                const count = slips.filter(slip =>
                                                                    isSlipMatchingCustomer(slip, customerName, targetCust) &&
                                                                    formatSiteName(slip.constructionName) === s &&
                                                                    (slip.type === 'provisional' || slip.type === 'delivery') &&
                                                                    Array.isArray(slip.items) &&
                                                                    slip.items.some(it => (it.deliveredQuantity !== undefined ? it.deliveredQuantity : (it.quantity || 0)) > 0)
                                                                ).length;
                                                                return (
                                                                    <div 
                                                                        key={s} 
                                                                        onMouseDown={() => {
                                                                            justPickedSiteRef.current = true;
                                                                            setSiteName(s);
                                                                            setShowSiteSuggestions(false);
                                                                            promptRecalcIfScopeChanged(customerName, s, 'site_change');
                                                                        }} 
                                                                        className="px-4 py-3 hover:bg-rose-50 cursor-pointer border-b border-slate-50 last:border-0 flex items-center justify-between"
                                                                    >
                                                                        <div className="flex items-center gap-2">
                                                                            <MapPin size={12} className="text-rose-400 shrink-0" />
                                                                            <span className="text-sm font-bold text-slate-800">{s}</span>
                                                                        </div>
                                                                        {count > 0 && (
                                                                            <span className="text-[9px] font-black text-rose-500 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full shrink-0">
                                                                                納品 {count}件
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })}
                                                        </>
                                                    ) : customerName ? (
                                                        <div className="px-4 py-4 text-center text-xs text-slate-400 font-bold">
                                                            <MapPin size={16} className="mx-auto mb-1 text-slate-300" />
                                                            この顧客の現場履歴はありません
                                                        </div>
                                                    ) : null}
                                                </div>
                                            )}
                                        </div>

                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">発注者</label><input value={orderingPerson} onChange={e => setOrderingPerson(e.target.value)} placeholder="発注者名" className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold" /></div>
                                        <div><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">注文番号</label><input value={customerOrderNumber} onChange={e => setCustomerOrderNumber(e.target.value)} placeholder="注文番号" className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold" /></div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">受付担当 <span className="text-rose-500">*</span></label><input value={receivingPerson} onChange={e => setReceivingPerson(e.target.value)} placeholder="担当者名" className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold" /></div>
                                        <div>
                                            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">備考</label>
                                            <input value={note} onChange={e => setNote(e.target.value)} placeholder="指示事項・備考などの入力..." className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold outline-none focus:ring-2 focus:ring-blue-500" />
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">配送先指定</label><select value={dest} onChange={e => setDest(e.target.value as any)} className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold outline-none focus:ring-2 focus:ring-blue-500">{Object.entries(DestLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                                        <div><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">希望配送時間</label><select value={time} onChange={e => setTime(e.target.value as any)} className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold outline-none focus:ring-2 focus:ring-blue-500">{Object.entries(DeliveryTimeLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="relative"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">受注日</label><input type="date" value={orderDate} onChange={e => setOrderDate(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold focus:ring-2 focus:ring-blue-500 outline-none" /></div>
                                        <div className="relative"><label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1 block">出庫日</label><input type="date" value={slipDate} onChange={e => setSlipDate(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border rounded-2xl font-bold focus:ring-2 focus:ring-blue-500 outline-none" /></div>
                                    </div>
                                    <div className="border-t pt-6">
                                        <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 grow flex flex-col min-h-0">
                                            <div className="flex justify-between items-center mb-6">
                                                <h3 className="text-sm font-black flex items-center gap-2"><ShoppingCart size={18} className="text-blue-600" /> 出庫資材リスト ({cart.length})</h3>
                                                <div className="flex flex-wrap gap-2">
                                                    {activeMode === 'sales' && !editingSlipId && cart.some(i => !(reslipToDeleteId && (i as any)._isReslipRow)) && (
                                                        <button onClick={handleRecalculateCartPrices} type="button" className="flex items-center gap-1.5 px-3 py-2 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-[10px] font-black hover:bg-blue-100 transition-all">
                                                            <RotateCcw size={13} /> 単価を再計算
                                                        </button>
                                                    )}
                                                    <button onClick={handleManualAdd} className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-xl text-[10px] font-black hover:bg-slate-800 transition-all shadow-md active:scale-95">
                                                        <Plus size={14} /> 自由入力行を追加
                                                    </button>
                                                    <button onClick={() => onClearCart()} className="flex items-center gap-2 px-4 py-2 bg-rose-50 text-rose-600 rounded-xl text-[10px] font-black hover:bg-rose-100 transition-colors">
                                                        <Trash2 size={14} /> 全て削除
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="flex gap-4 mb-6 no-print">
                                                <div className="relative flex-grow">
                                                    <Search className={`absolute left-4 top-4 ${activeMode === 'return' ? 'text-rose-400' : 'text-slate-400'}`} size={18} />
                                                    <input 
                                                        value={itemSearchQuery} 
                                                        onFocus={() => setShowItemSuggestions(true)}
                                                        onChange={e => { setItemSearchQuery(e.target.value); setSuggestionLimit(100); setShowItemSuggestions(true); }} 
                                                        placeholder={activeMode === 'return' ? "現場の納品履歴から資材をピックアップ..." : "複数キーワードで資材を検索（例: VP 50 エルボ）"} 
                                                        className={`w-full pl-12 pr-4 py-4 bg-slate-50 border-2 ${activeMode === 'return' ? 'border-rose-100 focus:border-rose-500' : 'border-slate-100 focus:border-blue-500'} rounded-2xl font-bold transition-all outline-none shadow-inner text-sm`} 
                                                    />
                                                    {showItemSuggestions && itemSuggestions.length > 0 && (
                                                        <div className="absolute top-full left-0 right-0 bg-white border border-slate-200 shadow-[0_20px_50px_rgba(0,0,0,0.2)] z-[100] rounded-[1.5rem] mt-2 flex flex-col overflow-hidden max-h-[440px]">
                                                            <div className="bg-slate-50 px-4 py-2 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b flex justify-between items-center">
                                                                <span>
                                                                    {totalMatchingCount > itemSuggestions.length
                                                                        ? `${itemSuggestions.length.toLocaleString()}件表示中 (全 ${totalMatchingCount.toLocaleString()} 件)`
                                                                        : `検索結果 (${totalMatchingCount.toLocaleString()}件)`}
                                                                </span>
                                                                {selectedSuggestions.size > 0 && <span className="text-blue-600">{selectedSuggestions.size}件 選択中</span>}
                                                            </div>
                                                            <div className="flex-grow overflow-y-auto overflow-x-hidden divide-y divide-slate-100">
                                                                {itemSuggestions.map((i: any) => {
                                                                    const key = getSuggestionKey(i);
                                                                    const isSelected = selectedSuggestions.has(key);
                                                                    const liveRet = activeMode === 'return' && i.historyMonth ? getReturnBucketLiveInfo(i) : null;
                                                                    const isExhausted = Boolean(liveRet?.isExhausted);
                                                                    const inCartCount = liveRet?.inCartCount || 0;
                                                                    const inCartQty = liveRet?.inCartQty || 0;
                                                                    const displayRemaining = liveRet ? Math.max(0, liveRet.remaining) : (i.availableQuantity ?? '-');
                                                                    return (
                                                                        <div 
                                                                            key={key} 
                                                                            aria-disabled={isExhausted}
                                                                            className={`group p-3.5 flex items-start gap-3 transition-colors ${isExhausted ? 'bg-slate-50/90 opacity-65 cursor-not-allowed' : `hover:bg-slate-50 cursor-pointer ${isSelected ? 'bg-blue-50/50' : ''}`}`}
                                                                        >
                                                                            <div 
                                                                                onClick={(e) => { e.stopPropagation(); if (!isExhausted) handleToggleSuggestion(i); }} 
                                                                                className={`mt-0.5 w-6 h-6 shrink-0 rounded-md border-2 flex items-center justify-center transition-all ${isExhausted ? 'border-slate-200 bg-slate-100 cursor-not-allowed' : isSelected ? 'bg-blue-600 border-blue-600 text-white shadow-sm' : 'border-slate-200 group-hover:border-blue-400 bg-white'}`}
                                                                            >
                                                                                {isExhausted ? <X size={12} className="text-slate-300" /> : isSelected ? <Check size={16} strokeWidth={4} /> : <div className="w-1.5 h-1.5 bg-slate-200 rounded-full group-hover:bg-blue-300"></div>}
                                                                            </div>
                                                                            <div 
                                                                                onClick={() => { if (!isExhausted) handleAddFromMaster(i); }} 
                                                                                className="flex-grow min-w-0"
                                                                            >
                                                                                {/* 1段目: 商品名（十分な幅を確保）と単価 */}
                                                                                <div className="flex items-start justify-between gap-2 mb-1">
                                                                                    <span className={`font-extrabold text-sm leading-snug break-words min-w-0 flex-1 transition-colors ${isExhausted ? 'text-slate-400' : 'text-slate-900 group-hover:text-blue-700'}`}>{i.name}</span>
                                                                                    <div className="flex flex-col items-end shrink-0">
                                                                                        <span className={`text-sm font-black whitespace-nowrap ${isExhausted ? 'text-slate-400' : 'text-blue-700'}`}>¥{(i.appliedPrice || 0).toLocaleString()}</span>
                                                                                        <span className="text-[9px] font-bold text-slate-400 whitespace-nowrap">標準: ¥{(i.sellingPrice || 0).toLocaleString()}</span>
                                                                                    </div>
                                                                                </div>
                                                                                {/* 2段目: メーカー・型式・寸法 と操作案内 */}
                                                                                <div className="flex items-center justify-between gap-2">
                                                                                    <span className="text-xs text-slate-700 font-mono font-bold truncate min-w-0 tracking-tight">
                                                                                        {i.manufacturer && <span className="mr-2 text-slate-500 bg-slate-100 px-1.5 py-0.5 text-[10px] font-black rounded">{i.manufacturer}</span>}
                                                                                        {[i.model, i.dimensions, i.size ? `(${i.size})` : ''].filter(Boolean).join(' ')}
                                                                                    </span>
                                                                                    {isExhausted ? (
                                                                                        <span className="text-[9px] font-black text-rose-500 shrink-0 whitespace-nowrap">残なし（追加不可）</span>
                                                                                    ) : inCartCount > 0 ? (
                                                                                        <span className="text-[9px] font-bold text-amber-600 shrink-0 whitespace-nowrap">カート追加済</span>
                                                                                    ) : (
                                                                                        <span className="text-[9px] font-bold text-slate-300 group-hover:text-blue-400 transition-colors shrink-0 whitespace-nowrap">クリックで即時追加</span>
                                                                                    )}
                                                                                </div>
                                                                                {/* 3段目（返品モード）: 納品月・リアルタイム残数・カート済表示・納品書確認ボタン */}
                                                                                {i.historyMonth && (
                                                                                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                                                                        <span className="text-[9px] bg-rose-50 text-rose-600 px-2 py-0.5 rounded font-black whitespace-nowrap">{i.historyMonth} 納品</span>
                                                                                        <span className={`text-[9px] px-2 py-0.5 rounded font-black whitespace-nowrap ${isExhausted ? 'bg-rose-100 text-rose-700' : inCartCount > 0 ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-slate-100 text-slate-600'}`}>
                                                                                            残: {displayRemaining}
                                                                                        </span>
                                                                                        {inCartCount > 0 && (
                                                                                            <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded font-black whitespace-nowrap">
                                                                                                カート済{inCartQty > 0 ? `（入力: ${inCartQty}）` : ''}
                                                                                            </span>
                                                                                        )}
                                                                                        {i.sourceSlipNos && i.sourceSlipNos.length > 0 && (
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={(e) => { e.stopPropagation(); handlePreviewSourceSlips(i.sourceSlipNos); }}
                                                                                                className="text-[9px] bg-blue-50 hover:bg-blue-100 text-blue-600 px-2 py-0.5 rounded font-black border border-blue-200 inline-flex items-center gap-1 transition-colors max-w-full cursor-pointer"
                                                                                                title={`元伝票 (${i.sourceSlipNos.join(', ')}) をプレビュー確認`}
                                                                                            >
                                                                                                <FileText size={10} className="shrink-0" />
                                                                                                <span className="truncate">納品書確認 ({i.sourceSlipNos[0]}{i.sourceSlipNos.length > 1 ? ` 他${i.sourceSlipNos.length - 1}` : ''})</span>
                                                                                            </button>
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    );
                                                                })}
                                                                {totalMatchingCount > itemSuggestions.length && (
                                                                    <div className="p-3 bg-slate-50/70 text-center">
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => { e.stopPropagation(); setSuggestionLimit(prev => prev + 100); }}
                                                                            className="px-4 py-2 bg-white hover:bg-blue-50 text-blue-600 font-black text-xs rounded-xl border border-blue-200 shadow-sm transition-colors"
                                                                        >
                                                                            さらに100件を表示（残り {(totalMatchingCount - itemSuggestions.length).toLocaleString()} 件）
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="p-4 bg-slate-50 border-t flex gap-3">
                                                                <button 
                                                                    onClick={() => { setItemSearchQuery(''); setShowItemSuggestions(false); setSelectedSuggestions(new Map()); }} 
                                                                    className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition-all"
                                                                >
                                                                    キャンセル
                                                                </button>
                                                                <div className="flex-grow"></div>
                                                                {selectedSuggestions.size > 0 ? (
                                                                    <button 
                                                                        onClick={handleBulkAdd} 
                                                                        className="flex-grow py-3 bg-blue-600 text-white rounded-xl text-xs font-black shadow-lg shadow-blue-200 hover:bg-blue-700 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                                                                    >
                                                                        <PlusCircle size={14} />
                                                                        選択した {selectedSuggestions.size} 件をカートに追加
                                                                    </button>
                                                                ) : (
                                                                    <p className="text-[10px] text-slate-400 font-bold self-center italic">アイテムをクリックして選択</p>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                                {activeMode === 'return' && (
                                                    <label className={`flex items-center gap-3 px-6 py-4 ${isAnalyzingReturn ? 'bg-slate-400' : 'bg-gradient-to-br from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700'} text-white rounded-2xl font-black text-xs cursor-pointer shadow-xl transition-all active:scale-95 shrink-0`}>
                                                        {isAnalyzingReturn ? <Loader2 className="animate-spin" size={20} /> : <Sparkles size={20} />}
                                                        <span>{isAnalyzingReturn ? 'AI解析中...' : '手書きメモを解析'}</span>
                                                        <input type="file" accept="image/*" className="hidden" onChange={e => {
                                                            const file = e.target.files?.[0];
                                                            if (file) handleReturnAIAnalysis(file);
                                                        }} disabled={isAnalyzingReturn} />
                                                    </label>
                                                )}
                                            </div>
                                            <table className="w-full text-sm">
                                                <thead><tr className="text-slate-400 text-[10px] uppercase font-black tracking-widest border-b pb-2"><th className="w-8"></th><th className="pb-2 text-left">品名 / 明細</th><th className="w-24 text-center pb-2">数量</th><th className="w-32 text-center pb-2">適用単価 / 標準価格</th><th className="w-12"></th></tr></thead>
                                                <DragDropContext onDragEnd={handleDragEnd}>
                                                    <Droppable droppableId="cart-items">
                                                        {(provided) => (
                                                            <tbody
                                                                {...provided.droppableProps}
                                                                ref={provided.innerRef}
                                                                className="divide-y"
                                                            >
                                                                {cart.map((item, idx) => {
                                                                    let liveAvail: number | undefined = undefined;
                                                                    let liveCartRemaining: number | undefined = undefined;
                                                                    let liveBucketCartTotal: number | undefined = undefined;
                                                                    let liveSourceNos: string[] | undefined = undefined;
                                                                    if (activeMode === 'return' && ((item as any).historyMonth || (item as any).historyKey)) {
                                                                        const rawHistKey = typeof (item as any).historyKey === 'string' ? (item as any).historyKey.replace(/__\d+$/, '') : '';
                                                                        const matched = matchReturnHistoryBucket(item, siteHistoryItems);
                                                                        const bucketKey = matched?.historyKey || rawHistKey;
                                                                        const usage = bucketKey ? returnCartUsageByHistoryKey.get(bucketKey) : undefined;
                                                                        liveAvail = matched ? matched.availableQuantity : 0;
                                                                        liveBucketCartTotal = usage ? usage.qty : Math.abs(item.quantity || 0);
                                                                        liveCartRemaining = liveAvail - liveBucketCartTotal;
                                                                        liveSourceNos = matched?.sourceSlipNos;
                                                                    }
                                                                    return (
                                                                        <CartItemRow
                                                                            key={item.id}
                                                                            item={item}
                                                                            index={idx}
                                                                            activeMode={activeMode}
                                                                            onUpdateCart={onUpdateCart}
                                                                            handleRegisterToMaster={handleRegisterToMaster}
                                                                            onDelete={handleDeleteFromCart}
                                                                            isProvEdit={editingSlipId ? archivedSlips.find(s => s.id === editingSlipId)?.type === 'provisional' : false}
                                                                            onPreviewSourceSlips={handlePreviewSourceSlips}
                                                                            liveAvailableQuantity={liveAvail}
                                                                            liveCartRemainingQuantity={liveCartRemaining}
                                                                            liveBucketCartTotal={liveBucketCartTotal}
                                                                            liveSourceSlipNos={liveSourceNos}
                                                                        />
                                                                    );
                                                                })}
                                                                {provided.placeholder}
                                                            </tbody>
                                                        )}
                                                    </Droppable>
                                                </DragDropContext>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div className="bg-white p-8 rounded-[2.5rem] border flex flex-col gap-6 shadow-xl sticky top-0 h-fit">
                                <h3 className="font-black border-b pb-4 text-slate-700 uppercase tracking-widest text-xs">出庫アクション</h3>
                                <button
                                    data-save-slip-btn="true"
                                    onMouseDown={() => {
                                        pendingSaveClickRef.current = true;
                                        window.setTimeout(() => { pendingSaveClickRef.current = false; }, 300);
                                    }}
                                    onClick={handleSave}
                                    disabled={isSaving || cart.length === 0}
                                    className={`w-full py-5 ${activeMode === 'return' ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200' : 'bg-blue-600 hover:bg-blue-700 shadow-blue-200'} text-white font-black rounded-2xl shadow-2xl transition-all active:scale-95 disabled:bg-slate-300 uppercase tracking-widest text-sm`}
                                >
                                    {isSaving ? <Loader2 className="animate-spin mx-auto" /> : (editingSlipId ? '修正内容で確定' : (activeMode === 'return' ? '返品伝票を保存' : '出庫伝票を保存'))}
                                </button>
                                {editingSlipId ? (
                                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-center">
                                        <p className="text-[10px] text-amber-600 leading-relaxed font-bold">【修正モード】金額や数量を調整し、「修正内容で確定」を押すと履歴が更新されます。</p>
                                    </div>
                                ) : (
                                    <div className="p-4 bg-slate-50 border rounded-2xl text-center">
                                        <p className="text-[10px] text-slate-400 leading-relaxed font-bold">保存後、伝票は「出庫待ち」に移動します。作業用伝票を印刷してピッキングを開始してください。</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : activeTab === 'history' ? (
                        <div className="flex flex-col h-full overflow-hidden animate-fade-in">
                            <div className="bg-white rounded-[2rem] border-b p-6 flex flex-col gap-4 shadow-sm mb-6">
                                <div className="flex flex-col md:flex-row items-center gap-4">
                                    <div className="flex items-center gap-3 shrink-0">
                                        <span className="text-xs font-black text-slate-400 uppercase tracking-widest">対象月:</span>
                                        <input
                                            type="month"
                                            value={targetMonth}
                                            onChange={e => {
                                                const nextMonth = e.target.value;
                                                setTargetMonth(nextMonth);
                                                setCustomPeriodsByCustomer(loadPersistedCustomPeriods(nextMonth));
                                                setPeriodDraftsByCustomer({});
                                                setPeriodEditorOpenCustomer(null);
                                            }}
                                            className="px-4 py-2.5 border rounded-2xl font-black bg-slate-50 outline-none"
                                        />
                                    </div>
                                    <div className="flex-grow relative w-full"><Search className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" size={18} /><input value={historySearchQuery} onChange={e => setHistorySearchQuery(e.target.value)} placeholder="顧客名、現場名、または商品名・型式で検索して履歴を呼び出し..." className="w-full pl-14 pr-6 py-3.5 bg-slate-50 border-none rounded-2xl font-bold outline-none focus:ring-2 focus:ring-emerald-500 shadow-inner" /></div>
                                    <button
                                        onClick={() => {
                                            setShowCustomAddCustomerBar(prev => {
                                                const next = !prev;
                                                if (next && (!customAddStart || !customAddEnd)) {
                                                    const monthPeriod = getBillingPeriod(targetMonth, 99);
                                                    setCustomAddStart(monthPeriod.start);
                                                    setCustomAddEnd(monthPeriod.end);
                                                }
                                                return next;
                                            });
                                        }}
                                        className={`p-3 rounded-2xl flex items-center gap-2 border transition-all shrink-0 ${showCustomAddCustomerBar ? 'bg-indigo-600 text-white border-indigo-600 shadow-lg' : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'}`}
                                        title="通常期間に伝票が無い取引先でも、任意の開始日〜請求締日を指定して表示・請求発行します（決算など）"
                                    >
                                        <Calendar size={18} />
                                        <span className="text-[10px] font-black tracking-wider hidden lg:inline">任意期間で取引先追加</span>
                                    </button>
                                    <button
                                        onClick={() => {
                                            if (isAdminUnlocked) {
                                                setIsAdminUnlocked(false);
                                                return;
                                            }
                                            const pw = prompt('管理者パスワードを入力してください');
                                            if (pw === (settings?.adminPassword || '0000')) {
                                                setIsAdminUnlocked(true);
                                            } else if (pw !== null) {
                                                alert('パスワードが違います');
                                            }
                                        }}
                                        className={`p-3 rounded-2xl flex items-center gap-2 transition-all shrink-0 ${isAdminUnlocked ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-200' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`}
                                        title={isAdminUnlocked ? "金額を非表示" : "金額を表示 (管理者専用)"}
                                    >
                                        {isAdminUnlocked ? <EyeOff size={20} /> : <Eye size={20} />}
                                        <span className="text-[10px] font-black uppercase tracking-widest hidden lg:inline">{isAdminUnlocked ? 'HIDE TOTAL' : 'SHOW TOTAL'}</span>
                                    </button>
                                    <label className="p-3 rounded-2xl flex items-center gap-2 bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 cursor-pointer transition-all shrink-0" title="PCに保存した請求書控えファイル(JSON)を読み込んでプレビュー表示">
                                        <FileText size={18} />
                                        <span className="text-[10px] font-black uppercase tracking-widest hidden lg:inline">控え読込</span>
                                        <input type="file" accept=".json" className="hidden" onChange={handleImportInvoiceSnapshotFile} />
                                    </label>
                                </div>
                                {showCustomAddCustomerBar && (
                                    <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-2xl flex flex-wrap items-center gap-3">
                                        <span className="text-[11px] font-black text-indigo-800">任意期間で取引先を表示:</span>
                                        <select
                                            value={customAddCustomerName}
                                            onChange={e => {
                                                const pickedName = e.target.value;
                                                setCustomAddCustomerName(pickedName);
                                                if (pickedName) {
                                                    const cObj = findCustomerByName(pickedName);
                                                    const cCovers = slips.filter(s => s.type === 'cover' && s.constructionName === '全現場一括集計' && isSlipMatchingCustomer(s, pickedName, cObj));
                                                    const latestCov = findLatestGlobalCover(cCovers);
                                                    const latestEnd = getCoverPeriod(latestCov)?.end;
                                                    const monthEnd = getBillingPeriod(targetMonth, 99).end;
                                                    if (latestEnd && latestEnd.startsWith(targetMonth)) {
                                                        const nextStart = shiftIsoDate(latestEnd, 1);
                                                        const nextStartMonthEnd = getBillingPeriod(nextStart.slice(0, 7), 99).end;
                                                        setCustomAddStart(nextStart);
                                                        setCustomAddEnd(nextStartMonthEnd);
                                                    } else {
                                                        const defP = resolveCustomerBillingPeriod({ targetMonth, closingDay: cObj?.closingDay || 99, customerGlobalCovers: cCovers });
                                                        setCustomAddStart(defP.start);
                                                        setCustomAddEnd(defP.end);
                                                    }
                                                }
                                            }}
                                            className="px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                                        >
                                            <option value="">取引先を選択...</option>
                                            {[...customers].sort((a, b) => a.name.localeCompare(b.name)).map(cust => (
                                                <option key={cust.id} value={cust.name}>{cust.name}</option>
                                            ))}
                                        </select>
                                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                                            <span>開始日</span>
                                            <input type="date" max="9999-12-31" value={customAddStart} onChange={e => setCustomAddStart(e.target.value)} className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-xs font-bold" />
                                            <span>〜 請求締日</span>
                                            <input type="date" max="9999-12-31" value={customAddEnd} onChange={e => setCustomAddEnd(e.target.value)} className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-xs font-bold" />
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!customAddCustomerName) return alert('取引先を選択してください。');
                                                if (!customAddStart || !customAddEnd || customAddStart > customAddEnd) {
                                                    return alert('開始日は請求締日以前にしてください。');
                                                }
                                                setCustomPeriodsByCustomer(prev => ({
                                                    ...prev,
                                                    [customAddCustomerName]: { start: customAddStart, end: customAddEnd }
                                                }));
                                                setPeriodDraftsByCustomer(prev => ({
                                                    ...prev,
                                                    [customAddCustomerName]: { start: customAddStart, end: customAddEnd }
                                                }));
                                                setPeriodEditorOpenCustomer(customAddCustomerName);
                                                setExpandedCustomers(prev => new Set(prev).add(customAddCustomerName));
                                                setShowCustomAddCustomerBar(false);
                                            }}
                                            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm transition-all"
                                        >
                                            この期間で表示
                                        </button>
                                    </div>
                                )}
                            </div>
                            <div className="flex-grow overflow-y-auto space-y-6">
                                {customerHierarchy.map(([c, sMap]) => {
                                    const matchedCustObj = findCustomerByName(c);
                                    const custClosingDay = matchedCustObj?.closingDay || 99;
                                    const customerGlobalCovers = slips.filter(s =>
                                        s.type === 'cover' &&
                                        isSlipMatchingCustomer(s, c, matchedCustObj) &&
                                        s.constructionName === '全現場一括集計'
                                    );
                                    const activePeriod = resolveCustomerBillingPeriod({
                                        targetMonth,
                                        closingDay: custClosingDay,
                                        customerGlobalCovers,
                                        customPeriod: customPeriodsByCustomer[c] || null
                                    });
                                    const coversEndingInMonth = customerGlobalCovers
                                        .filter(s => {
                                            const p = getCoverPeriod(s);
                                            return Boolean(p && p.end.startsWith(targetMonth));
                                        })
                                        .sort((a, b) => (getCoverPeriod(a)?.end || '').localeCompare(getCoverPeriod(b)?.end || ''));
                                    const latestGlobalCover = findLatestGlobalCover(customerGlobalCovers);
                                    const isPeriodEditorOpen = periodEditorOpenCustomer === c;
                                    // 年を含めて表示し、年の打ち間違いにすぐ気づけるようにする（QA id=252 5つ目）
                                    const formatDateWithYear = (d: string) => d.length === 10 ? `${d.slice(0, 4)}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : d;
                                    const monthLastDate = getBillingPeriod(targetMonth, 99).end;
                                    const latestEndInOrBeforeMonth = customerGlobalCovers
                                        .map(cov => getCoverPeriod(cov)?.end || '')
                                        .filter(ed => ed && ed < monthLastDate)
                                        .sort()
                                        .pop();
                                    // 「前回の翌日〜月末」の終了日は、対象月の末日ではなく開始日の月の末日にする（QA id=252 4つ目）
                                    const quickNextStart = latestEndInOrBeforeMonth ? shiftIsoDate(latestEndInOrBeforeMonth, 1) : '';
                                    const quickNextEnd = quickNextStart ? getBillingPeriod(quickNextStart.slice(0, 7), 99).end : '';

                                    // 入力途中の値で勝手に元へ戻らないよう、期間指定欄はドラフト状態を持ち onBlur/適用 で確定する（QA id=252 5つ目）
                                    const draftPeriod = periodDraftsByCustomer[c] || { start: activePeriod.start, end: activePeriod.end };
                                    const isDraftRangeInvalid = Boolean(
                                        /^\d{4}-\d{2}-\d{2}$/.test(draftPeriod.start) &&
                                        /^\d{4}-\d{2}-\d{2}$/.test(draftPeriod.end) &&
                                        draftPeriod.start > draftPeriod.end
                                    );
                                    const commitPeriodDraft = (nextStart: string, nextEnd: string) => {
                                        if (!/^\d{4}-\d{2}-\d{2}$/.test(nextStart) || !/^\d{4}-\d{2}-\d{2}$/.test(nextEnd)) return;
                                        if (nextStart > nextEnd) return;
                                        setCustomPeriodsByCustomer(prev => ({
                                            ...prev,
                                            [c]: { start: nextStart, end: nextEnd }
                                        }));
                                    };

                                    // 通常の締め期間内に現在の表示期間外の伝票（12/31締め済み等）がある時は枚数と日付を1行で知らせる（QA id=252 7つ目）
                                    const regularPeriodForMonth = getBillingPeriod(targetMonth, custClosingDay);
                                    const hiddenRegularInfo = (() => {
                                        if (regularPeriodForMonth.start === activePeriod.start && regularPeriodForMonth.end === activePeriod.end) {
                                            return null;
                                        }
                                        const hiddenDates = new Set<string>();
                                        let hiddenCount = 0;
                                        archivedSlips.forEach(sl => {
                                            if (!isSlipMatchingCustomer(sl, c, matchedCustObj)) return;
                                            const hasItems = Array.isArray(sl.items) && sl.items.length > 0;
                                            const hiddenMatchedDates: string[] = [];
                                            if (sl.type === 'return') {
                                                const inReg = sl.date >= regularPeriodForMonth.start && sl.date <= regularPeriodForMonth.end;
                                                const inAct = sl.date >= activePeriod.start && sl.date <= activePeriod.end;
                                                if (inReg && !inAct) hiddenMatchedDates.push(sl.date);
                                            } else if (hasItems) {
                                                sl.items.forEach(it => {
                                                    const eff = it.date || sl.date;
                                                    const inReg = eff >= regularPeriodForMonth.start && eff <= regularPeriodForMonth.end;
                                                    const inAct = eff >= activePeriod.start && eff <= activePeriod.end;
                                                    if (inReg && !inAct) hiddenMatchedDates.push(eff);
                                                });
                                            } else {
                                                const inReg = sl.date >= regularPeriodForMonth.start && sl.date <= regularPeriodForMonth.end;
                                                const inAct = sl.date >= activePeriod.start && sl.date <= activePeriod.end;
                                                if (inReg && !inAct) hiddenMatchedDates.push(sl.date);
                                            }
                                            if (hiddenMatchedDates.length > 0) {
                                                hiddenCount++;
                                                hiddenMatchedDates.forEach(d => hiddenDates.add(d));
                                            }
                                        });
                                        if (hiddenCount === 0) return null;
                                        const sortedDates = Array.from(hiddenDates).sort();
                                        return { count: hiddenCount, dates: sortedDates };
                                    })();

                                    const periodTabs = buildCustomerPeriodTabs({
                                        targetMonth,
                                        closingDay: custClosingDay,
                                        customerGlobalCovers,
                                        customPeriod: customPeriodsByCustomer[c] || null
                                    });
                                    const isMultiPeriodTabs = periodTabs.length > 1;

                                    return (
                                    <div key={c} className="bg-white rounded-[2.5rem] shadow-sm border overflow-hidden">
                                        <div className="p-5 bg-slate-900 text-white flex flex-col gap-3 cursor-pointer" onClick={() => setExpandedCustomers(prev => { const n = new Set(prev); n.has(c) ? n.delete(c) : n.add(c); return n; })}>
                                            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                                                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                                                    <Building2 size={24} className="text-emerald-400 shrink-0" />
                                                    <h3 className="text-lg md:text-xl font-black truncate">{c}</h3>
                                                    {isMultiPeriodTabs ? (
                                                        <div className="flex flex-wrap items-center gap-1.5" onClick={e => e.stopPropagation()}>
                                                            {periodTabs.map(tab => {
                                                                const isTabActive = tab.start === activePeriod.start && tab.end === activePeriod.end;
                                                                const tabTag = tab.kind === 'issued'
                                                                    ? '発行済'
                                                                    : tab.kind === 'unbilled_remainder'
                                                                        ? '未発行'
                                                                        : tab.kind === 'custom'
                                                                            ? '指定'
                                                                            : '';
                                                                return (
                                                                    <button
                                                                        key={`${tab.start}_${tab.end}`}
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setCustomPeriodsByCustomer(prev => ({
                                                                                ...prev,
                                                                                [c]: { start: tab.start, end: tab.end }
                                                                            }));
                                                                            setPeriodDraftsByCustomer(prev => ({
                                                                                ...prev,
                                                                                [c]: { start: tab.start, end: tab.end }
                                                                            }));
                                                                        }}
                                                                        className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-black border whitespace-nowrap transition-all ${
                                                                            isTabActive
                                                                                ? (tab.kind === 'issued'
                                                                                    ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-md'
                                                                                    : 'bg-amber-400 text-slate-950 border-amber-300 shadow-md')
                                                                                : 'bg-white/10 hover:bg-white/20 text-slate-200 border-white/20'
                                                                        }`}
                                                                        title={`クリックして対象期間 ${tab.start}〜${tab.end} の伝票一覧・合計・発行ボタンへ切り替えます`}
                                                                    >
                                                                        対象期間: {formatDateWithYear(tab.start)}〜{formatDateWithYear(tab.end)}{tabTag ? ` (${tabTag})` : ''}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    ) : (
                                                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-black border whitespace-nowrap ${activePeriod.isCustomSelected ? 'bg-amber-400/20 text-amber-300 border-amber-400/40' : activePeriod.adjustedFromPrevCover ? 'bg-sky-400/20 text-sky-300 border-sky-400/40' : 'bg-white/10 text-slate-300 border-white/15'}`}>
                                                            {activePeriod.isCustomSelected ? '指定期間: ' : '対象期間: '}
                                                            {formatDateWithYear(activePeriod.start)}〜{formatDateWithYear(activePeriod.end)}
                                                            {activePeriod.adjustedFromPrevCover ? ' (前回翌日〜)' : ''}
                                                        </span>
                                                    )}
                                                    {isAdminUnlocked && (
                                                        <div className="px-3 py-1 bg-emerald-400/10 border border-emerald-400/20 rounded-full flex items-center gap-2 animate-in fade-in zoom-in duration-300">
                                                            <span className="text-[10px] font-black text-emerald-500/60 uppercase tracking-tighter">TOTAL:</span>
                                                            <span className="text-base md:text-lg font-mono font-black text-emerald-400">
                                                                ¥{Math.round((Array.from(sMap.values()).flat() as Slip[]).reduce((acc, s) => {
                                                                    const total = (s as any)._periodAmount ?? s.totalAmount ?? 0;
                                                                    return acc + (total * 1.1);
                                                                }, 0)).toLocaleString()}
                                                            </span>
                                                            <span className="text-[10px] font-black text-emerald-400 opacity-60">(税込)</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
                                                    <button
                                                        type="button"
                                                        disabled={isInvoiceSnapshotBusy}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setPeriodEditorOpenCustomer(prev => {
                                                                const opening = prev !== c;
                                                                if (opening) {
                                                                    setPeriodDraftsByCustomer(dp => ({
                                                                        ...dp,
                                                                        [c]: { start: activePeriod.start, end: activePeriod.end }
                                                                    }));
                                                                }
                                                                return opening ? c : null;
                                                            });
                                                        }}
                                                        className={`px-3 py-2 rounded-2xl text-[10px] font-black border transition-all flex items-center gap-1.5 ${activePeriod.isCustomSelected ? 'bg-amber-500/25 border-amber-400 text-amber-200 hover:bg-amber-500/35' : isPeriodEditorOpen ? 'bg-white/25 border-white/40 text-white' : 'bg-white/10 border-white/15 text-slate-200 hover:bg-white/20'}`}
                                                        title="決算などでいつもと違う開始日・請求締日を指定して請求書を発行します"
                                                    >
                                                        <Calendar size={13} />
                                                        <span>期間指定</span>
                                                    </button>
                                                    <button
                                                        disabled={isInvoiceSnapshotBusy}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const matchedCov = activePeriod.matchedExistingCover as Slip | undefined;
                                                            if (matchedCov) {
                                                                const savedDateStr = new Date(matchedCov.snapshotSavedAt || matchedCov.updatedAt || matchedCov.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                                                                const ok = window.confirm(
                                                                    `すでに保存済みの請求書控え（${matchedCov.slipNumber} / ${activePeriod.start}〜${activePeriod.end} / ${savedDateStr}）があります。\n\n` +
                                                                    `伝票の修正などを反映して、同じ期間のまま請求書を作り直しますか？（控えも最新の内容に上書き更新されます）\n\n` +
                                                                    `※ 別の期間（例: 決算の12/16〜12/31など）で新しく発行したい場合は「キャンセル」を押し、「期間指定」から期間を選んでください。`
                                                                );
                                                                if (!ok) return;
                                                                handleInvoiceIssuance(c, null, Array.from(sMap.values()).flat() as Slip[], { reissueCover: matchedCov });
                                                                return;
                                                            }
                                                            handleInvoiceIssuance(c, null, Array.from(sMap.values()).flat() as Slip[]);
                                                        }}
                                                        className={`flex-1 sm:flex-none bg-blue-600 hover:bg-blue-700 px-4 md:px-5 py-2.5 rounded-2xl text-[10px] font-black shadow-xl active:scale-95 transition-all ${isInvoiceSnapshotBusy ? 'opacity-60 cursor-wait' : ''}`}
                                                    >
                                                        {isInvoiceSnapshotBusy
                                                            ? '保存中...'
                                                            : activePeriod.matchedExistingCover
                                                                ? `請求書を再作成 (${formatDateWithYear(activePeriod.end)}締)`
                                                                : (activePeriod.isCustomSelected || activePeriod.isUnbilledRemainderDefault)
                                                                    ? `一括請求書を発行 (${formatDateWithYear(activePeriod.start)}〜${formatDateWithYear(activePeriod.end)})`
                                                                    : '一括請求書を発行'}
                                                    </button>
                                                    {expandedCustomers.has(c) ? <ChevronDown size={24} className="shrink-0" /> : <ChevronRight size={24} className="shrink-0" />}
                                                </div>
                                            </div>

                                            {/* 対象月に終了する保存済み一括請求書控え一覧（同月複数回締めもすべて表示・最新のみ取消可） */}
                                            {coversEndingInMonth.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10" onClick={e => e.stopPropagation()}>
                                                    {coversEndingInMonth.map(cov => {
                                                        const covP = getCoverPeriod(cov);
                                                        const covSavedStr = new Date(cov.snapshotSavedAt || cov.updatedAt || cov.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                                                        const isLatest = Boolean(latestGlobalCover?.id && cov.id === latestGlobalCover.id);
                                                        const endLabel = covP ? formatDateWithYear(covP.end) : '';
                                                        const rangeTitle = covP ? `${cov.slipNumber}（${covP.start} 〜 ${covP.end}）` : (cov.slipNumber || '');
                                                        const hasSnap = storage.hasInvoiceSnapshot(cov);
                                                        // 控え保存時刻より後に作成された該当期間の仮納品書・返品をカウント（QA id=257 2つ目）
                                                        const addedAfterSnapCount = (cov.snapshotSavedAt && covP)
                                                            ? archivedSlips.filter(sl => {
                                                                if (sl.type !== 'provisional' && sl.type !== 'return') return false;
                                                                if (!isSlipMatchingCustomer(sl, c, matchedCustObj)) return false;
                                                                if ((sl.createdAt || 0) <= cov.snapshotSavedAt!) return false;
                                                                if (sl.type === 'return') return sl.date >= covP.start && sl.date <= covP.end;
                                                                if (Array.isArray(sl.items) && sl.items.length > 0) {
                                                                    return sl.items.some(it => {
                                                                        const eff = it.date || sl.date;
                                                                        return eff >= covP.start && eff <= covP.end;
                                                                    });
                                                                }
                                                                return sl.date >= covP.start && sl.date <= covP.end;
                                                            }).length
                                                            : 0;
                                                        return (
                                                            <div key={cov.id} className="inline-flex flex-wrap items-center gap-1.5">
                                                            <div className="inline-flex items-center rounded-2xl overflow-hidden shadow-lg border border-amber-400/40 bg-amber-500/15">
                                                                {hasSnap ? (
                                                                    <button
                                                                        type="button"
                                                                        disabled={isInvoiceSnapshotBusy}
                                                                        onClick={() => handleOpenSavedSnapshot(cov)}
                                                                        className={`bg-amber-500 hover:bg-amber-600 text-white px-3 py-2 text-[10px] font-black flex items-center gap-1.5 transition-all ${isInvoiceSnapshotBusy ? 'opacity-60 cursor-wait' : ''}`}
                                                                        title={`${rangeTitle} の発行済控えを開きます`}
                                                                    >
                                                                        <FileText size={12} />
                                                                        <span>{isInvoiceSnapshotBusy ? '処理中...' : `発行済控え ${endLabel}締 (${covSavedStr})`}</span>
                                                                    </button>
                                                                ) : (
                                                                    <span className="bg-slate-700 text-slate-200 px-3 py-2 text-[10px] font-black flex items-center gap-1.5" title={rangeTitle}>
                                                                        <FileText size={12} />
                                                                        <span>{cov.slipNumber || '請求書'} {endLabel}締</span>
                                                                    </span>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    disabled={isInvoiceSnapshotBusy}
                                                                    onClick={() => {
                                                                        const ok = window.confirm(
                                                                            `${rangeTitle} の請求書を、同じ期間のまま作り直しますか？（控えも最新の内容に上書き更新されます）`
                                                                        );
                                                                        if (!ok) return;
                                                                        handleInvoiceIssuance(c, null, [], { reissueCover: cov });
                                                                    }}
                                                                    className="px-2.5 py-2 bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-black border-l border-white/10 transition-colors"
                                                                    title={`${rangeTitle} を同じ期間のまま再作成`}
                                                                >
                                                                    再作成
                                                                </button>
                                                                {isLatest && (
                                                                    <button
                                                                        type="button"
                                                                        disabled={isInvoiceSnapshotBusy}
                                                                        onClick={() => handleCancelLatestInvoice(c, matchedCustObj, cov)}
                                                                        className="px-2.5 py-2 bg-rose-600/90 hover:bg-rose-600 text-white text-[10px] font-black border-l border-white/10 flex items-center gap-1 transition-colors"
                                                                        title={`最新の請求書 ${rangeTitle} を取り消して正しい期間で出し直せるようにします`}
                                                                    >
                                                                        <Trash2 size={11} />
                                                                        <span>取消</span>
                                                                    </button>
                                                                )}
                                                            </div>
                                                            {addedAfterSnapCount > 0 && (
                                                                <span
                                                                    className="px-2.5 py-1 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-200 text-[10px] font-black whitespace-nowrap"
                                                                    title={`この控え（${covSavedStr}保存）より後に、期間 ${covP?.start}〜${covP?.end} の伝票が ${addedAfterSnapCount} 枚増えています。まだお客様へ渡していなければ「再作成」で反映できます`}
                                                                >
                                                                    控えの後に{addedAfterSnapCount}枚増えています
                                                                </span>
                                                            )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>

                                        {/* 通常の締め期間内に表示期間外の伝票がある場合の1行案内（QA id=252 7つ目） */}
                                        {hiddenRegularInfo && (
                                            <div className="px-6 py-2.5 bg-sky-50 border-b border-sky-200 text-[11px] font-bold text-sky-900 flex flex-wrap items-center gap-2">
                                                <Info size={14} className="text-sky-600 shrink-0" />
                                                <span>
                                                    通常の締め期間（{formatDateWithYear(regularPeriodForMonth.start)}〜{formatDateWithYear(regularPeriodForMonth.end)}）のうち、現在の表示期間外にある伝票が <strong>{hiddenRegularInfo.count}枚</strong> あります
                                                    （日付: {hiddenRegularInfo.dates.slice(0, 6).map(formatDateWithYear).join(', ')}{hiddenRegularInfo.dates.length > 6 ? ` 他${hiddenRegularInfo.dates.length - 6}日` : ''}／消えていません。「期間指定」で確認できます）
                                                </span>
                                            </div>
                                        )}

                                        {/* 任意期間指定パネル（決算などの臨時締日・同月複数回締め用・No.124） */}
                                        {isPeriodEditorOpen && (
                                            <div className="px-6 py-4 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center gap-3">
                                                <span className="text-xs font-black text-amber-900 flex items-center gap-1.5">
                                                    <Calendar size={14} /> 集計期間を指定:
                                                </span>
                                                <div className="flex items-center gap-1.5">
                                                    <input
                                                        type="date"
                                                        max="9999-12-31"
                                                        value={draftPeriod.start}
                                                        onChange={e => {
                                                            const nextStart = e.target.value;
                                                            setPeriodDraftsByCustomer(prev => ({
                                                                ...prev,
                                                                [c]: { start: nextStart, end: (prev[c]?.end ?? activePeriod.end) }
                                                            }));
                                                        }}
                                                        onBlur={e => commitPeriodDraft(e.target.value, draftPeriod.end)}
                                                        onKeyDown={e => { if (e.key === 'Enter') commitPeriodDraft((e.target as HTMLInputElement).value, draftPeriod.end); }}
                                                        className={`px-3 py-1.5 bg-white border rounded-xl font-mono text-xs font-bold text-slate-800 ${isDraftRangeInvalid ? 'border-rose-400' : 'border-amber-300'}`}
                                                    />
                                                    <span className="text-xs font-black text-amber-800">〜</span>
                                                    <input
                                                        type="date"
                                                        max="9999-12-31"
                                                        value={draftPeriod.end}
                                                        onChange={e => {
                                                            const nextEnd = e.target.value;
                                                            setPeriodDraftsByCustomer(prev => ({
                                                                ...prev,
                                                                [c]: { start: (prev[c]?.start ?? activePeriod.start), end: nextEnd }
                                                            }));
                                                        }}
                                                        onBlur={e => commitPeriodDraft(draftPeriod.start, e.target.value)}
                                                        onKeyDown={e => { if (e.key === 'Enter') commitPeriodDraft(draftPeriod.start, (e.target as HTMLInputElement).value); }}
                                                        className={`px-3 py-1.5 bg-white border rounded-xl font-mono text-xs font-bold text-slate-800 ${isDraftRangeInvalid ? 'border-rose-400' : 'border-amber-300'}`}
                                                    />
                                                    <button
                                                        type="button"
                                                        disabled={isDraftRangeInvalid}
                                                        onClick={() => commitPeriodDraft(draftPeriod.start, draftPeriod.end)}
                                                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white rounded-xl text-[10px] font-black transition-all"
                                                    >
                                                        反映
                                                    </button>
                                                </div>
                                                {isDraftRangeInvalid && (
                                                    <span className="text-[10px] font-black text-rose-600">開始日は請求締日以前にしてください</span>
                                                )}
                                                {quickNextStart && quickNextEnd && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setPeriodDraftsByCustomer(prev => ({
                                                                ...prev,
                                                                [c]: { start: quickNextStart, end: quickNextEnd }
                                                            }));
                                                            setCustomPeriodsByCustomer(prev => ({
                                                                ...prev,
                                                                [c]: { start: quickNextStart, end: quickNextEnd }
                                                            }));
                                                        }}
                                                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[10px] font-black shadow-sm transition-all"
                                                        title={`直前の締日(${latestEndInOrBeforeMonth})の翌日からその月の末日(${quickNextEnd})までをセットします`}
                                                    >
                                                        前回の翌日({formatDateWithYear(quickNextStart)})〜月末({formatDateWithYear(quickNextEnd)})
                                                    </button>
                                                )}
                                                {customPeriodsByCustomer[c] && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setCustomPeriodsByCustomer(prev => {
                                                                const next = { ...prev };
                                                                delete next[c];
                                                                return next;
                                                            });
                                                            setPeriodDraftsByCustomer(prev => {
                                                                const next = { ...prev };
                                                                delete next[c];
                                                                return next;
                                                            });
                                                        }}
                                                        className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-xl text-[10px] font-black transition-all"
                                                    >
                                                        通常期間に戻す
                                                    </button>
                                                )}
                                                <span className="text-[10px] font-bold text-amber-800/80 ml-auto">
                                                    ※ 日付入力後に欄外クリックまたは「反映」で一覧・合計・発行ボタンに反映されます
                                                </span>
                                            </div>
                                        )}

                                        {expandedCustomers.has(c) && (
                                            <div className="p-6 space-y-6 bg-slate-50/30">
                                                {sMap.size === 0 && (
                                                    <div className="p-6 bg-white rounded-2xl border border-dashed border-slate-300 text-center text-xs font-bold text-slate-400">
                                                        対象期間（{activePeriod.start} 〜 {activePeriod.end}）の確定済み伝票はありません。
                                                    </div>
                                                )}
                                                {Array.from(sMap.entries()).map(([sNameVal, slipList]) => (
                                                    <div key={sNameVal} className="bg-white rounded-[2rem] border overflow-hidden shadow-sm">
                                                        <div className="p-4 bg-slate-100/50 border-b flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                                                            <span className="font-black text-sm px-2 truncate block w-full sm:w-auto">{formatSiteName(sNameVal)}</span>
                                                            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                                                                {(() => {
                                                                    const formattedSite = formatSiteName(sNameVal);
                                                                    const allSiteCoversForSite = slips.filter(s =>
                                                                        s.type === 'cover' &&
                                                                        isSlipMatchingCustomer(s, c, matchedCustObj) &&
                                                                        s.constructionName === formattedSite &&
                                                                        storage.hasInvoiceSnapshot(s)
                                                                    );
                                                                    const siteCoversInMonth = allSiteCoversForSite
                                                                        .filter(s => {
                                                                            const p = getCoverPeriod(s);
                                                                            if (p) return p.end.startsWith(targetMonth);
                                                                            return Boolean(s.slipNumber?.startsWith(`DET-${targetMonth.replace('-', '')}-`));
                                                                        })
                                                                        .sort((a, b) => (getCoverPeriod(a)?.end || '').localeCompare(getCoverPeriod(b)?.end || ''));
                                                                    const matchingSiteCoverForActive = allSiteCoversForSite.find(s => {
                                                                        const p = getCoverPeriod(s);
                                                                        return Boolean(p && p.start === activePeriod.start && p.end === activePeriod.end);
                                                                    });
                                                                    // 終了日だけ同じ既存現場控えがある場合も上書き前に確認窓を出す（QA id=252 1つ目）
                                                                    const sameEndSiteCover = !matchingSiteCoverForActive
                                                                        ? allSiteCoversForSite.find(s => getCoverPeriod(s)?.end === activePeriod.end)
                                                                        : undefined;
                                                                    return (
                                                                        <>
                                                                            {siteCoversInMonth.map(sc => {
                                                                                const scP = getCoverPeriod(sc);
                                                                                const scSavedStr = new Date(sc.snapshotSavedAt || sc.updatedAt || sc.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                                                                                const scEndLabel = scP ? `${formatDateWithYear(scP.end)}締 ` : '';
                                                                                return (
                                                                                    <button
                                                                                        key={sc.id}
                                                                                        disabled={isInvoiceSnapshotBusy}
                                                                                        onClick={() => handleOpenSavedSnapshot(sc)}
                                                                                        className={`flex-1 sm:flex-none bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2.5 rounded-xl text-[10px] font-black shadow-md transition-all active:scale-95 flex items-center justify-center gap-1 ${isInvoiceSnapshotBusy ? 'opacity-60 cursor-wait' : ''}`}
                                                                                        title={`${sc.slipNumber || '現場控え'}${scP ? `（${scP.start}〜${scP.end}）` : ''} を開きます`}
                                                                                    >
                                                                                        <FileText size={12} />
                                                                                        <span>{isInvoiceSnapshotBusy ? '処理中...' : `現場控え ${scEndLabel}(${scSavedStr})`}</span>
                                                                                    </button>
                                                                                );
                                                                            })}
                                                                            <button
                                                                                disabled={isInvoiceSnapshotBusy}
                                                                                onClick={() => {
                                                                                    if (matchingSiteCoverForActive) {
                                                                                        const scSavedStr = new Date(matchingSiteCoverForActive.snapshotSavedAt || matchingSiteCoverForActive.updatedAt || matchingSiteCoverForActive.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                                                                                        const ok = window.confirm(
                                                                                            `すでに保存済みの現場明細控え（${activePeriod.start}〜${activePeriod.end} / ${scSavedStr}）があります。\n\n` +
                                                                                            `伝票の修正などを反映して、現場別明細を作り直しますか？（控えも最新の内容に上書き更新されます）`
                                                                                        );
                                                                                        if (!ok) return;
                                                                                        handleInvoiceIssuance(c, sNameVal, slipList, { reissueCover: matchingSiteCoverForActive });
                                                                                        return;
                                                                                    }
                                                                                    if (sameEndSiteCover) {
                                                                                        const oldP = getCoverPeriod(sameEndSiteCover);
                                                                                        const oldStr = oldP ? `${oldP.start}〜${oldP.end}` : (sameEndSiteCover.date || '');
                                                                                        const ok = window.confirm(
                                                                                            `同じ請求締日（${activePeriod.end}）の現場明細控え（${sameEndSiteCover.slipNumber || '現場控え'} / ${oldStr}）がすでに保存されています。\n\n` +
                                                                                            `新しい期間（${activePeriod.start}〜${activePeriod.end}）で上書き更新してよろしいですか？`
                                                                                        );
                                                                                        if (!ok) return;
                                                                                    }
                                                                                    handleInvoiceIssuance(c, sNameVal, slipList);
                                                                                }}
                                                                                className={`flex-1 sm:flex-none bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl text-[10px] font-black shadow-md transition-all active:scale-95 ${isInvoiceSnapshotBusy ? 'opacity-60 cursor-wait' : ''}`}
                                                                            >
                                                                                {isInvoiceSnapshotBusy ? '保存中...' : (matchingSiteCoverForActive ? `現場明細を再作成 (${formatDateWithYear(activePeriod.end)}締)` : '現場別明細発行')}
                                                                            </button>
                                                                        </>
                                                                    );
                                                                })()}
                                                            </div>
                                                        </div>
                                                        <div className="divide-y">
                                                            {slipList.map(sl => (
                                                                <div key={sl.id} className="p-4 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                                                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6 flex-grow">
                                                                        <div className="font-mono text-slate-400 text-xs sm:w-28 shrink-0">{sl.date}</div>
                                                                        <div className="flex flex-col gap-0.5">
                                                                            <div className="flex items-center gap-2">
                                                                                <span className="font-black text-sm whitespace-nowrap">{getSlipLabel(sl.type)}</span>
                                                                                <span className="text-[9px] text-slate-400 font-mono bg-slate-100 px-1.5 py-0.5 rounded shrink-0">No.{sl.slipNumber || 'UNK'}</span>
                                                                            </div>
                                                                            {sl.items?.[0] && (
                                                                                <div className="text-[10px] text-slate-500 font-bold truncate max-w-[200px]">
                                                                                    {sl.items[0].name} {sl.items.length > 1 ? ` 他 ${sl.items.length - 1}点` : ''}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                        <div className="sm:hidden border-t border-slate-100 my-1"></div>
                                                                        <div className="font-mono font-black text-slate-900 sm:w-32 sm:text-right">
                                                                            ¥{(((sl as any)._periodAmount ?? sl.totalAmount) || 0).toLocaleString()}
                                                                        </div>
                                                                    </div>
                                                                    <div className="flex items-center justify-end gap-3 shrink-0">
                                                                        <button 
                                                                            onClick={() => sl.id && storage.updateSlip(sl.id, { isReviewed: !sl.isReviewed })} 
                                                                            className={`p-2.5 rounded-xl transition-all flex items-center gap-1.5 ${sl.isReviewed ? 'text-emerald-500 bg-emerald-50/50 hover:bg-emerald-100' : 'text-slate-300 hover:text-emerald-500 hover:bg-emerald-50'}`}
                                                                            title={sl.isReviewed ? "確認済み (クリックで解除)" : "未確認 (クリックで確認完了)"}
                                                                        >
                                                                            {sl.isReviewed ? <CheckSquare size={18} /> : <Square size={18} />}
                                                                        </button>
                                                                        <button onClick={() => { setPrintingSlips(splitSlipIntoPages(sl)); }} className="p-2.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all" title="再印刷">
                                                                            <Printer size={18} />
                                                                        </button>
                                                                        {(sl.type === 'provisional' || sl.type === 'return') && (
                                                                            <button onClick={() => handleEditSlip(sl)} className="p-2.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-all" title="修正">
                                                                                <Edit3 size={18} />
                                                                            </button>
                                                                        )}
                                                                        <button onClick={() => sl.id && setDeletingSlipId(sl.id)} className="p-2.5 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all" title="削除">
                                                                            <Trash2 size={18} />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-4 animate-fade-in">
                            {(activeTab === 'pending' ? pendingOutbounds : reslips).map(s => (
                                <div key={s.id} className={`bg-white p-4 md:p-6 rounded-[2rem] border flex flex-col md:flex-row justify-between items-start md:items-center shadow-sm hover:shadow-xl transition-all border-l-8 ${(activeTab === 'reslip' || s.isFromReslip) ? 'border-l-orange-500' : 'border-l-blue-600'} gap-4`}>
                                    <div className="flex items-center gap-4 w-full md:w-auto overflow-hidden">
                                        <div className="relative shrink-0">
                                            <div className={`w-12 h-12 md:w-16 md:h-16 ${activeTab === 'reslip' ? 'bg-orange-50 text-orange-600' : (s.isFromReslip ? 'bg-orange-50 text-orange-600' : 'bg-blue-50 text-blue-600')} rounded-[1.5rem] flex items-center justify-center shadow-inner`}><FileText size={24} className="md:w-8 md:h-8" /></div>
                                            {(activeTab === 'reslip' || s.isFromReslip) && (
                                                <div className="absolute -top-1.5 -right-1.5 w-6 h-6 md:w-7 md:h-7 bg-gradient-to-r from-orange-500 to-amber-500 text-white rounded-full flex items-center justify-center shadow-md border-2 border-white" title="欠品再作成伝票">
                                                    <span className="text-[9px] md:text-[10px] font-black leading-none">再</span>
                                                </div>
                                            )}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="font-black text-base md:text-lg text-slate-900 leading-tight whitespace-nowrap overflow-hidden text-ellipsis flex items-center gap-2">
                                                {s.customerName} <span className="text-xs text-slate-400 font-bold tracking-tight inline-block">({formatSiteName(s.constructionName)})</span>
                                                {activeTab === 'reslip' && <span className="bg-orange-100 text-orange-700 text-[9px] px-2 py-0.5 rounded-full font-black border border-orange-200">欠品・未納</span>}
                                                {(activeTab === 'pending' && s.isFromReslip) && (
                                                    <span className="bg-gradient-to-r from-orange-500 to-amber-500 text-white text-[10px] px-2.5 py-0.5 rounded-full font-black shadow-md flex items-center gap-1 animate-pulse">
                                                        <RotateCcw size={10} className="stroke-[3]" /> 再作成伝票 (元欠品分)
                                                    </span>
                                                )}
                                                {s.source === 'link' && <span className="bg-gradient-to-r from-emerald-500 to-teal-500 text-white text-[9px] px-2 py-0.5 rounded-full font-black animate-pulse shadow-sm">LINK注文</span>}
                                            </div>
                                            {s.items && s.items.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                                                    {activeTab === 'reslip' ? (
                                                        s.items.map((item, idx) => (
                                                            <span key={idx} className="px-2.5 py-1 bg-orange-50 text-[10px] font-black text-orange-800 rounded-lg border border-orange-200/80 flex items-center gap-1 shadow-sm">
                                                                <Package size={12} className="text-orange-500 shrink-0" />
                                                                <span>{item.name} {item.model ? `(${item.model})` : ''}</span>
                                                                <span className="bg-orange-200/60 px-1.5 py-0.5 rounded text-[9px] font-bold ml-0.5">✕{item.quantity}</span>
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <div className="px-2 py-0.5 bg-blue-50 text-[10px] font-black text-blue-700 rounded-lg border border-blue-100 flex items-center gap-1.5 shadow-sm">
                                                            <Package size={12} className="text-blue-400" />
                                                            {s.items[0].name} {s.items.length > 1 ? ` 外 ${s.items.length - 1}点` : ''}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            <div className="text-[10px] text-slate-400 font-mono mt-1 font-bold uppercase tracking-widest flex items-center gap-2">
                                                <span>{new Date(s.createdAt).toLocaleString()}</span>
                                                <span className="hidden md:inline text-slate-300 mx-2">|</span>
                                                <span className="hidden md:inline">SlipNo: {s.slipNumber || 'UNK'}</span>
                                                <span className="hidden md:inline text-slate-300 mx-2">|</span>
                                                <span>{s.items.length} Items</span>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex gap-2 w-full md:w-auto shrink-0">
                                        {activeTab === 'pending' ? (
                                            <>
                                                <button onClick={() => { setConfirmingOutbound(s); setActualQuantities(s.items.reduce((a, v, idx) => ({ ...a, [`${v.id}-${idx}`]: v.quantity }), {} as Record<string, number>)); }} className="flex-1 md:flex-none bg-blue-600 hover:bg-blue-700 text-white px-4 md:px-8 py-3 rounded-2xl text-[10px] md:text-[11px] font-black shadow-xl shadow-blue-100 active:scale-95 transition-all uppercase tracking-widest whitespace-nowrap">
                                                    <span className="md:hidden">実数入力</span><span className="hidden md:inline">実数確定して仮納品書発行</span>
                                                </button>
                                                <button onClick={() => { setPrintingSlips(splitSlipIntoPages(s)); }} className="flex-1 md:flex-none bg-white border border-slate-200 px-4 md:px-6 py-3 rounded-2xl text-[10px] md:text-[11px] font-black hover:bg-slate-50 transition-all uppercase tracking-widest whitespace-nowrap">
                                                    <span className="md:hidden">プレビュー</span><span className="hidden md:inline">出庫用伝票を印刷</span>
                                                </button>
                                                <button onClick={() => handleEditSlip(s)} className="p-3 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded-2xl transition-all" title="内容を修正">
                                                    <Edit3 size={20} />
                                                </button>
                                            </>
                                        ) : (
                                            <div className="flex gap-2 flex-1 md:flex-none">
                                                <button 
                                                    onClick={() => { setPrintingSlips(splitSlipIntoPages(s)); }} 
                                                    className="flex-1 md:flex-none bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 px-4 md:px-5 py-3 rounded-2xl text-[10px] md:text-[11px] font-black transition-all flex items-center justify-center gap-1.5 active:scale-95 shadow-sm whitespace-nowrap"
                                                    title="欠品伝票の中身を印刷プレビューで確認"
                                                >
                                                    <Eye size={16} className="text-slate-600" />
                                                    <span className="md:hidden">プレビュー</span>
                                                    <span className="hidden md:inline">プレビュー確認</span>
                                                </button>
                                                <button 
                                                    onClick={() => handleRestoreReslip(s)} 
                                                    className="flex-1 md:flex-none bg-emerald-600 hover:bg-emerald-700 text-white px-4 md:px-8 py-3 rounded-2xl text-[10px] md:text-[11px] font-black shadow-xl shadow-emerald-100 active:scale-95 transition-all uppercase tracking-widest whitespace-nowrap flex items-center justify-center gap-2"
                                                >
                                                    <RotateCcw size={16} />
                                                    <span className="md:hidden">再作成</span>
                                                    <span className="hidden md:inline">欠品分を再作成</span>
                                                </button>
                                            </div>
                                        )}
                                        <button
                                            disabled
                                            className="p-3 text-slate-300 opacity-30 cursor-not-allowed rounded-2xl transition-all"
                                            title="[準備中] 請求メール直接送信機能は蓋（非活性）が適用されています"
                                        >
                                            <Mail size={20} />
                                        </button>
                                        <button onClick={() => s.id && setDeletingSlipId(s.id)} className="p-3 text-slate-300 hover:text-rose-500 hover:bg-rose-50 rounded-2xl transition-all" title="削除"><Trash2 size={20} /></button>
                                    </div>
                                </div>
                            ))}
                            {(activeTab === 'pending' ? pendingOutbounds : reslips).length === 0 && (
                                <div className="flex flex-col items-center justify-center py-32 text-slate-300">
                                    <History size={64} className="opacity-10 mb-6" />
                                    <p className="text-sm font-black uppercase tracking-[0.2em] opacity-30">現在、対象の伝票はありません</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
            {showReturnResolutionModal && (
                <ReturnResolutionModal
                    results={returnAmbiguityResults}
                    onApply={handleApplyAIResults}
                    onClose={() => setShowReturnResolutionModal(false)}
                />
            )}
            <style>{`
                .no-spin-buttons::-webkit-outer-spin-button,
                .no-spin-buttons::-webkit-inner-spin-button {
                    -webkit-appearance: none;
                    margin: 0;
                }
                .no-spin-buttons {
                    -moz-appearance: textfield;
                }
                         @media print {
                            @page { size: A4; margin: 0; }
                            body { -webkit-print-color-adjust: exact; }
                            .print-hidden, .print\\:hidden { display: none !important; }
                            #print-target {
                                transform: none !important;
                                width: 100% !important;
                                margin: 0 !important;
                                padding: 0 !important;
                            }
                        }
                    `}</style>
        </div >
    );
};
