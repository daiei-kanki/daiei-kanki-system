import React from 'react';
import { normalizeForSearch, getAppliedPrice, naturalCompare } from '../services/searchUtils';
import * as storage from '../services/firebaseService';
import {
    MaterialItem,
    SortConfig,
    SortField,
    PricingRule,
    Customer
} from '../types';
import {
    Edit2,
    Plus,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
    Package,
    User,
    MapPin,
    CheckSquare,
    Square,
    Trash2,
    Printer,
    Database,
    Landmark,
    Calendar,
    X,
    Save,
    RotateCcw,
    Calculator
} from 'lucide-react';

interface MaterialTableProps {
    items: MaterialItem[];
    pricingRules: PricingRule[];
    customers: Customer[];
    activeCustomer: string | null;
    activeSite: string | null;
    onCustomerChange: (name: string | null) => void;
    onSiteChange: (site: string | null) => void;
    onEdit: (item: MaterialItem) => void;
    onDelete: (id: string) => void;
    onAddToSlip: (item: MaterialItem, price: number) => void;
    sortConfig: SortConfig;
    onSort: (field: SortField) => void;
    selectedIds: Set<string>;
    onToggleSelect: (id: string) => void;
    onSelectAll: (ids: string[]) => void;
    onBulkDelete: (ids: string[]) => Promise<void>;
    onBulkUpdate: (updates: { id: string; data: Partial<MaterialItem> }[]) => Promise<void>;
    onPrint: (items: MaterialItem[]) => void;
}

export const MaterialTable: React.FC<MaterialTableProps> = ({
    items,
    pricingRules,
    customers,
    activeCustomer,
    activeSite,
    onCustomerChange,
    onSiteChange,
    onEdit,
    onAddToSlip,
    sortConfig,
    onSort,
    selectedIds,
    onToggleSelect,
    onSelectAll,
    onBulkDelete,
    onBulkUpdate,
    onPrint
}) => {
    const [filters, setFilters] = React.useState({ category: '', name: '', manufacturer: '', model: '', location: '' });
    const [deferredFilters, setDeferredFilters] = React.useState(filters);

    // 入力負荷軽減のためのデバウンス処理 (300ms)
    React.useEffect(() => {
        const timer = setTimeout(() => {
            setDeferredFilters(filters);
        }, 300);
        return () => clearTimeout(timer);
    }, [filters]);

    // 検索処理の高速化: 各アイテムの検索対象文字列を正規化して事前に保持（×↔x、全角半角、かなカナ、スペース差を吸収）
    const searchableItems = React.useMemo(() => {
        return items.map(item => ({
            ...item,
            _searchName: normalizeForSearch(item.name || ''),
            _searchCategory: normalizeForSearch(item.category || ''),
            _searchManufacturer: normalizeForSearch(item.manufacturer || ''),
            _searchModelParts: [
                normalizeForSearch(item.model || ''),
                normalizeForSearch(item.dimensions || ''),
                normalizeForSearch(item.size || '')
            ],
            _searchLocation: normalizeForSearch(item.location || '')
        }));
    }, [items]);

    const [showScheduled, setShowScheduled] = React.useState(false);
    const [calcRate, setCalcRate] = React.useState<string>('');
    const [calcType, setCalcType] = React.useState<'list_selling_rate' | 'list_cost_rate' | 'cost_markup' | 'cost_rate' | 'fixed'>('list_selling_rate');
    const [isProcessing, setIsProcessing] = React.useState(false);
    const [editingPriceId, setEditingPriceId] = React.useState<string | null>(null);
    const [editingListPriceId, setEditingListPriceId] = React.useState<string | null>(null);
    const [tempPrice, setTempPrice] = React.useState<string>('');
    const [tempListPrice, setTempListPrice] = React.useState<string>('');
    
    // 予告改定入力用 state
    const [editingScheduledId, setEditingScheduledId] = React.useState<string | null>(null);
    const [scheduledListPrice, setScheduledListPrice] = React.useState('');
    const [scheduledCostPrice, setScheduledCostPrice] = React.useState('');
    const [scheduledSellingPrice, setScheduledSellingPrice] = React.useState('');
    const [scheduledDate, setScheduledDate] = React.useState('');

    const initialPriceRef = React.useRef<string>('');
    const priceSavingRef = React.useRef<boolean>(false);

    const handlePriceUpdate = async (item: MaterialItem, value: string, isBlur: boolean = false) => {
        if (priceSavingRef.current) return;
        // 欄をクリックして何も変更せずにフォーカスを外しただけ(onBlur)の場合は保存せず閉じる
        if (isBlur && value.trim() === initialPriceRef.current.trim()) {
            setEditingPriceId(null);
            return;
        }
        const price = parseFloat(value);
        if (isNaN(price)) {
            setEditingPriceId(null);
            return;
        }
        if (!activeCustomer) return;
        if (price <= 0) {
            priceSavingRef.current = true;
            setEditingPriceId(null);
            alert('エラー: 単価ルール（固定単価）に0円以下の金額は保存できません。');
            priceSavingRef.current = false;
            return;
        }
        if ((item.costPrice || 0) > 0 && price < item.costPrice) {
            const loss = item.costPrice - price;
            priceSavingRef.current = true;
            setEditingPriceId(null);
            const ok = window.confirm(
                `⚠️ 原価割れ（逆ザヤ）の確認\n\n` +
                `${activeCustomer} 向け「${item.name}」\n` +
                `仕入値: ¥${item.costPrice.toLocaleString()} / 設定単価: ¥${price.toLocaleString()}（赤字 ¥${loss.toLocaleString()}）\n\n` +
                `このまま個別単価として保存してよろしいですか？`
            );
            if (!ok) {
                priceSavingRef.current = false;
                return;
            }
        }
        priceSavingRef.current = true;
        setEditingPriceId(null);
        try {
            const matchedCust = customers.find(c => c.name === activeCustomer);
            await storage.addPricingRule({
                ...(matchedCust?.id ? { customerId: matchedCust.id } : {}),
                customerName: activeCustomer,
                siteName: activeSite || '',
                category: item.category,
                model: item.model || '',
                dimensions: item.dimensions || '',
                materialId: item.id,
                materialName: item.name,
                method: 'fixed_price',
                value: price
            });
        } catch (e) {
            alert('価格の更新に失敗しました。');
        } finally {
            priceSavingRef.current = false;
        }
    };

    const handleListPriceUpdate = async (item: MaterialItem, value: string) => {
        const price = parseFloat(value);
        if (isNaN(price)) return;
        try {
            await storage.updateMaterial(item.id, { listPrice: price });
            setEditingListPriceId(null);
        } catch (e) { alert('定価の更新に失敗しました。'); }
    };

    const handleScheduledUpdate = async (item: MaterialItem) => {
        const lp = parseFloat(scheduledListPrice);
        const cp = parseFloat(scheduledCostPrice);
        const sp = parseFloat(scheduledSellingPrice);
        if (isNaN(lp) || isNaN(cp) || isNaN(sp) || !scheduledDate) {
            return alert('すべての項目（定価・仕入・売価・改定日）を正しく入力してください');
        }
        try {
            await storage.updateMaterial(item.id, {
                scheduledListPrice: lp,
                scheduledCostPrice: cp,
                scheduledSellingPrice: sp,
                scheduledPriceDate: scheduledDate,
            });
            setEditingScheduledId(null);
        } catch (e) { alert('予告改定の設定に失敗しました。'); }
    };

    const handleClearScheduled = async (item: MaterialItem) => {
        if (!window.confirm(`「${item.name}」の予告改定情報を取り消しますか？`)) return;
        try {
            await storage.updateMaterial(item.id, {
                scheduledListPrice: undefined,
                scheduledCostPrice: undefined,
                scheduledSellingPrice: undefined,
                scheduledPriceDate: undefined,
            });
        } catch (e) { alert('予告改定の取り消しに失敗しました。'); }
    };

    const handleBulkCalc = async () => {
        const rate = parseFloat(calcRate);
        if (isNaN(rate)) return alert("有効な数値を入力してください");

        if (activeCustomer) {
            const targetMethod: PricingRule['method'] = calcType === 'fixed' ? 'fixed_price' : (calcType === 'cost_markup' || calcType === 'cost_rate' ? 'markup_on_cost' : 'percent_of_list');
            if (targetMethod === 'fixed_price' && rate <= 0) {
                return alert('エラー: 単価ルール（固定単価）に0円以下の金額は保存できません。');
            }
            if (targetMethod === 'percent_of_list' && rate <= 0) {
                return alert('エラー: 単価ルール（定価の掛け率）に0%以下の値は保存できません。');
            }
            if (targetMethod === 'markup_on_cost' && rate <= -100) {
                return alert('エラー: 単価ルールが0円以下になる掛け率は保存できません。');
            }
            const targetItems = items.filter(i => selectedIds.has(i.id));
            const blockedReasons: string[] = [];
            targetItems.forEach(item => {
                const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
                const label = `${item.name}${spec ? ` (${spec})` : ''}`;
                if (targetMethod === 'percent_of_list') {
                    if (!item.listPrice || item.listPrice <= 0) {
                        blockedReasons.push(`・${label}: 定価が0円以下のため定価掛け率を適用不可`);
                    } else if (Math.round(item.listPrice * (rate / 100)) <= 0) {
                        blockedReasons.push(`・${label}: 計算結果が0円以下（定価 ¥${item.listPrice.toLocaleString()} × ${rate}%）`);
                    }
                } else if (targetMethod === 'markup_on_cost') {
                    if (!item.costPrice || item.costPrice <= 0) {
                        blockedReasons.push(`・${label}: 仕入原価が0円以下のため原価加算率を適用不可`);
                    } else if (Math.round(item.costPrice * (1 + (rate / 100))) <= 0) {
                        blockedReasons.push(`・${label}: 計算結果が0円以下（仕入 ¥${item.costPrice.toLocaleString()}）`);
                    }
                }
            });
            if (blockedReasons.length > 0) {
                const detail = blockedReasons.slice(0, 15).join('\n') + (blockedReasons.length > 15 ? `\n…他 ${blockedReasons.length - 15} 件` : '');
                return alert(`エラー: 適用単価が0円以下または計算不能になる資材が ${blockedReasons.length} 件含まれているため保存を中止しました（既存の単価ルールは変更されていません）。\n該当資材のチェックを外してから再実行してください。\n\n${detail}`);
            }
            const reverseMarginWarnings: string[] = [];
            targetItems.forEach(item => {
                if (!item.costPrice || item.costPrice <= 0) return;
                const estPrice = targetMethod === 'fixed_price'
                    ? rate
                    : targetMethod === 'percent_of_list'
                        ? Math.round((item.listPrice || 0) * (rate / 100))
                        : Math.round(item.costPrice * (1 + (rate / 100)));
                if (estPrice > 0 && estPrice < item.costPrice) {
                    const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
                    reverseMarginWarnings.push(`・${item.name}${spec ? ` (${spec})` : ''}: 仕入 ¥${item.costPrice.toLocaleString()} ＞ 売価 ¥${estPrice.toLocaleString()}（赤字 ¥${(item.costPrice - estPrice).toLocaleString()}）`);
                }
            });
            if (reverseMarginWarnings.length > 0) {
                const warnDetail = reverseMarginWarnings.slice(0, 15).join('\n') + (reverseMarginWarnings.length > 15 ? `\n…他 ${reverseMarginWarnings.length - 15} 件` : '');
                const okLoss = window.confirm(
                    `⚠️ 原価割れ（逆ザヤ）になる資材が ${reverseMarginWarnings.length} 件含まれています。\n\n${warnDetail}\n\nこのまま ${activeCustomer} の個別単価ルールとして保存してよろしいですか？`
                );
                if (!okLoss) return;
            }
            if (!window.confirm(`【確認】選択した${targetItems.length}件を、${activeCustomer}の個別単価ルールとして保存しますか？`)) return;
            setIsProcessing(true);
            try {
                const matchedCust = customers.find(c => c.name === activeCustomer);
                const newRules: Omit<PricingRule, 'id'>[] = targetItems.map(item => ({
                    ...(matchedCust?.id ? { customerId: matchedCust.id } : {}),
                    customerName: activeCustomer,
                    siteName: activeSite || '',
                    category: item.category,
                    model: item.model || '',
                    dimensions: item.dimensions || '',
                    materialId: item.id,
                    materialName: item.name,
                    method: targetMethod,
                    value: rate
                }));
                await Promise.all(newRules.map(r => storage.addPricingRule(r)));
                alert(`${activeCustomer}の個別単価ルールを保存しました。`);
            } catch (e) { alert("ルールの保存中にエラーが発生しました。"); }
            finally { setIsProcessing(false); }
            return;
        }

        // No.32: マスター標準価格の一括更新でも 0円以下・マイナスの誤設定を入口でブロックする
        if (calcType === 'fixed' && rate <= 0) {
            return alert('エラー: マスター標準売価に0円以下の金額は一括設定できません。');
        }
        if ((calcType === 'list_selling_rate' || calcType === 'list_cost_rate') && rate <= 0) {
            return alert('エラー: 定価掛け率に0%以下の値は一括設定できません。');
        }
        if (calcType === 'cost_markup' && rate <= -100) {
            return alert('エラー: 売価が0円以下になる原価加算率は一括設定できません。');
        }
        if (calcType === 'cost_rate' && (rate >= 100 || rate <= -100)) {
            return alert('エラー: 利益率は -100%超〜100%未満の範囲で指定してください。');
        }

        const selectedList = items.filter(i => selectedIds.has(i.id));
        const blockedStdReasons: string[] = [];
        const updates: { id: string; data: Partial<MaterialItem> }[] = [];
        selectedList.forEach(item => {
            const spec = [item.model, item.dimensions].filter(Boolean).join(' ');
            const label = `${item.name}${spec ? ` (${spec})` : ''}`;
            const updateData: Partial<MaterialItem> = {};
            if (calcType === 'fixed') {
                updateData.sellingPrice = Math.round(rate);
            } else if (calcType === 'list_selling_rate' && item.listPrice > 0) {
                const v = Math.round(item.listPrice * (rate / 100));
                if (v <= 0) blockedStdReasons.push(`・${label}: 算出売価が0円以下（定価 ¥${item.listPrice.toLocaleString()} × ${rate}%）`);
                else updateData.sellingPrice = v;
            } else if (calcType === 'list_cost_rate' && item.listPrice > 0) {
                const v = Math.round(item.listPrice * (rate / 100));
                if (v <= 0) blockedStdReasons.push(`・${label}: 算出仕入値が0円以下（定価 ¥${item.listPrice.toLocaleString()} × ${rate}%）`);
                else updateData.costPrice = v;
            } else if (calcType === 'cost_markup' && item.costPrice > 0) {
                const v = Math.round(item.costPrice * (1 + (rate / 100)));
                if (v <= 0) blockedStdReasons.push(`・${label}: 算出売価が0円以下（仕入 ¥${item.costPrice.toLocaleString()}）`);
                else updateData.sellingPrice = v;
            } else if (calcType === 'cost_rate' && item.costPrice > 0 && rate < 100) {
                const v = Math.round(item.costPrice / (1 - (rate / 100)));
                if (!Number.isFinite(v) || v <= 0) blockedStdReasons.push(`・${label}: 算出売価が0円以下（仕入 ¥${item.costPrice.toLocaleString()}）`);
                else updateData.sellingPrice = v;
            }
            if (Object.keys(updateData).length > 0) {
                updates.push({ id: item.id, data: updateData });
            }
        });

        if (blockedStdReasons.length > 0) {
            const detail = blockedStdReasons.slice(0, 15).join('\n') + (blockedStdReasons.length > 15 ? `\n…他 ${blockedStdReasons.length - 15} 件` : '');
            return alert(`エラー: 計算結果が0円以下になる資材が ${blockedStdReasons.length} 件含まれているため、標準価格の一括更新を中止しました。\n\n${detail}`);
        }
        if (updates.length === 0) {
            return alert("更新対象の資材がありません（定価または仕入値が0円の資材は対象外です）");
        }
        const stdReverseWarnings: string[] = [];
        updates.forEach(u => {
            const orig = selectedList.find(i => i.id === u.id);
            if (!orig) return;
            const nextCost = u.data.costPrice !== undefined ? u.data.costPrice : (orig.costPrice || 0);
            const nextSell = u.data.sellingPrice !== undefined ? u.data.sellingPrice : (orig.sellingPrice || 0);
            if (nextCost > 0 && nextSell > 0 && nextSell < nextCost) {
                const spec = [orig.model, orig.dimensions].filter(Boolean).join(' ');
                stdReverseWarnings.push(`・${orig.name}${spec ? ` (${spec})` : ''}: 仕入 ¥${nextCost.toLocaleString()} ＞ 売価 ¥${nextSell.toLocaleString()}（赤字 ¥${(nextCost - nextSell).toLocaleString()}）`);
            }
        });
        if (stdReverseWarnings.length > 0) {
            const warnDetail = stdReverseWarnings.slice(0, 15).join('\n') + (stdReverseWarnings.length > 15 ? `\n…他 ${stdReverseWarnings.length - 15} 件` : '');
            const okLoss = window.confirm(
                `⚠️ 原価割れ（逆ザヤ）になる資材が ${stdReverseWarnings.length} 件含まれています。\n\n${warnDetail}\n\nこのままマスター標準価格を更新してよろしいですか？`
            );
            if (!okLoss) return;
        }
        if (!window.confirm(`【ご注意】選択した${updates.length}件のマスター標準価格を上書き更新します。よろしいですか？`)) return;

        setIsProcessing(true);
        try { await onBulkUpdate(updates); } finally { setIsProcessing(false); }
    };

    const getPriceLabel = () => {
        if (activeCustomer) return `${activeCustomer}${(activeSite && activeSite.trim() !== '') ? ` (${activeSite})` : ''} 適用単価`;
        return "標準適用単価";
    };

    const SortIcon = ({ field, config }: { field: SortField, config: SortConfig }) => {
        if (config.field !== field) return <ArrowUpDown size={12} className="text-slate-300" />;
        return config.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
    };

    const isSearchActive = Object.values(deferredFilters).some(v => normalizeForSearch(v) !== '') || showScheduled;

    const filteredItems = React.useMemo(() => {
        if (!isSearchActive) return [];
        const matchField = (target: string, queryStr: string) => {
            const normQ = normalizeForSearch(queryStr);
            if (!normQ) return true;
            const tokens = normQ.split(/\s+/).filter(Boolean);
            const compactTarget = target.replace(/\s+/g, '');
            return tokens.every(tok => target.includes(tok) || compactTarget.includes(tok));
        };
        const matchModelParts = (parts: string[], queryStr: string) => {
            const normQ = normalizeForSearch(queryStr);
            if (!normQ) return true;
            const tokens = normQ.split(/\s+/).filter(Boolean);
            return tokens.every(tok =>
                parts.some(part => part.includes(tok) || part.replace(/\s+/g, '').includes(tok))
            );
        };

        return searchableItems.filter(item => {
            const baseFilter =
                matchField(item._searchCategory, deferredFilters.category) &&
                matchField(item._searchName, deferredFilters.name) &&
                matchField(item._searchManufacturer, deferredFilters.manufacturer) &&
                matchModelParts(item._searchModelParts, deferredFilters.model) &&
                matchField(item._searchLocation, deferredFilters.location);
            if (!baseFilter) return false;
            if (showScheduled) return !!item.scheduledPriceDate;
            return true;
        });
    }, [searchableItems, deferredFilters, showScheduled, isSearchActive]);

    const sortedItems = React.useMemo(() => {
        const sorted = [...filteredItems];
        if (sortConfig.field) {
            sorted.sort((a, b) => {
                const compare = (field: SortField): number => {
                    if (field === 'profitMargin') {
                        const getVal = (i: MaterialItem) => {
                            const ap = getAppliedPrice(i, activeCustomer, activeSite, pricingRules);
                            return ap > 0 ? ((ap - (i.costPrice || 0)) / ap) * 100 : -999;
                        };
                        return getVal(a) - getVal(b);
                    }

                    const aVal = a[field as keyof MaterialItem] || '';
                    const bVal = b[field as keyof MaterialItem] || '';

                    if (['listPrice', 'costPrice', 'sellingPrice'].includes(field)) {
                        return Number(aVal || 0) - Number(bVal || 0);
                    }
                    return naturalCompare(String(aVal), String(bVal));
                };

                // 1. メインのソート項目
                let cmp = compare(sortConfig.field);
                if (cmp !== 0) return sortConfig.direction === 'asc' ? cmp : -cmp;

                // 2. タイブレーク：品名
                if (sortConfig.field !== 'name') {
                    cmp = naturalCompare(a.name, b.name);
                    if (cmp !== 0) return cmp;
                }

                // 3. タイブレーク：型式
                if (sortConfig.field !== 'model') {
                    cmp = naturalCompare(a.model || '', b.model || '');
                    if (cmp !== 0) return cmp;
                }

                // 4. タイブレーク：寸法
                return naturalCompare(a.dimensions || '', b.dimensions || '');
            });
        }
        return sorted;
    }, [filteredItems, sortConfig, activeCustomer, activeSite, pricingRules]);

    const allVisibleIds = sortedItems.map(i => i.id);
    const isAllSelected = allVisibleIds.length > 0 && allVisibleIds.every(id => selectedIds.has(id));

    return (
        <div className="bg-white rounded-3xl shadow-xl flex flex-col h-full border border-slate-100 overflow-hidden">
            <div className="p-4 sm:p-6 bg-slate-50/80 border-b flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="bg-emerald-100 p-2.5 rounded-2xl text-emerald-600 shadow-sm"><Package size={20} /></div>
                    <div>
                        <h1 className="text-xl font-black text-slate-900 tracking-tight">資材マスター管理</h1>
                        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Inventory & Pricing Control</p>
                    </div>
                    {/* ルール件数表示（以前よりシンプルな位置に） */}
                    {pricingRules.length > 0 && activeCustomer && (
                        <div className="ml-2 flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-100 rounded-full">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse"></span>
                            <span className="text-[10px] font-black text-blue-600 uppercase">{activeCustomer}のルール {pricingRules.filter(r => r.customerName === activeCustomer).length}件</span>
                        </div>
                    )}
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                    <button onClick={() => setShowScheduled(!showScheduled)} className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-sm border ${showScheduled ? 'bg-rose-500 text-white border-rose-400 ring-4 ring-rose-100' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                        <Calendar size={14} /> 予告改定 {showScheduled && <span className="ml-1 bg-white/20 px-1.5 rounded-md">ON</span>}
                    </button>
                    <div className="flex items-center gap-2 bg-white px-4 py-2 rounded-xl border border-slate-200 shadow-sm min-w-0 flex-grow sm:flex-grow-0">
                        <User size={14} className="text-slate-400 shrink-0" />
                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mr-2 shrink-0">顧客:</span>
                        <select value={activeCustomer || ''} onChange={(e) => onCustomerChange(e.target.value || null)} className="bg-transparent border-none outline-none text-xs font-bold text-slate-700 flex-grow truncate min-w-0">
                            <option value="">標準単価</option>
                            {customers.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                        </select>
                    </div>
                    {activeCustomer && (
                        <div className="flex items-center gap-2 bg-white px-4 py-2 rounded-xl border border-slate-200 shadow-sm min-w-0 flex-grow sm:flex-grow-0 animate-in fade-in duration-200">
                            <MapPin size={14} className={`shrink-0 ${activeSite ? 'text-indigo-500' : 'text-slate-400'}`} />
                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mr-2 shrink-0">現場:</span>
                            <input
                                type="text"
                                list="active-site-list"
                                value={activeSite || ''}
                                onChange={(e) => onSiteChange(e.target.value || null)}
                                placeholder="全現場共通"
                                className="bg-transparent border-none outline-none text-xs font-bold text-slate-700 w-32 placeholder:text-slate-300 placeholder:font-normal"
                            />
                            <datalist id="active-site-list">
                                {Array.from(new Set(
                                    pricingRules
                                        .filter(r => r.customerName === activeCustomer && r.siteName)
                                        .map(r => r.siteName as string)
                                )).map(site => (
                                    <option key={site} value={site} />
                                ))}
                            </datalist>
                            {activeSite && (
                                <button onClick={() => onSiteChange(null)} className="text-slate-300 hover:text-slate-500 transition-colors ml-1" title="現場指定を解除">
                                    <X size={12} />
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <div className="p-3 sm:p-4 bg-white border-b flex flex-wrap items-center gap-3">
                {selectedIds.size > 0 && (
                    <div className="flex flex-wrap items-center gap-2 sm:gap-4 p-2 sm:p-3 bg-slate-900 rounded-[1.5rem] shadow-xl animate-in slide-in-from-top duration-300 w-full sm:w-auto">
                        <div className="flex items-center gap-2 px-3 border-r border-slate-700">
                            <span className="bg-blue-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full">{selectedIds.size}</span>
                            <span className="text-white text-[10px] font-bold">選択中</span>
                        </div>
                        <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl">
                            <select value={calcType} onChange={(e) => setCalcType(e.target.value as any)} className="bg-transparent text-white text-[10px] font-bold outline-none px-2 border-r border-slate-700">
                                <option value="list_selling_rate">定価の○％を売価に</option>
                                <option value="list_cost_rate">定価の○％を仕入に</option>
                                <option value="cost_markup">仕入の○％増を売価に</option>
                                <option value="cost_rate">利益率○％で売価算出</option>
                                <option value="fixed">一括指定金額(円)に</option>
                            </select>
                            <input type="number" value={calcRate} onChange={(e) => setCalcRate(e.target.value)} placeholder={calcType === 'fixed' ? "金額" : "％"} className="w-16 bg-transparent text-white text-[10px] font-black px-2 outline-none placeholder:text-slate-600" />
                            <button onClick={handleBulkCalc} className="bg-blue-500 hover:bg-blue-400 text-white px-3 py-1 rounded-lg text-[10px] font-black transition-all flex items-center gap-1 active:scale-95 shadow-lg"><Calculator size={10} /> 適用</button>
                        </div>
                        <div className="hidden sm:block h-4 w-px bg-slate-700"></div>
                        <button onClick={() => onPrint(items.filter(i => selectedIds.has(i.id)))} className="flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors text-[10px] font-black"><Printer size={12} /> 印刷</button>
                        <button onClick={() => { if (window.confirm('選択分を完全に削除しますか？')) onBulkDelete(Array.from(selectedIds)); }} className="flex items-center gap-1.5 text-rose-400 hover:text-rose-300 transition-colors text-[10px] font-black"><Trash2 size={12} /> 削除</button>
                    </div>
                )}
            </div>

            <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse min-w-[1000px]">
                    <thead className="sticky top-0 z-20 bg-white shadow-sm border-b">
                        <tr>
                            <th className="p-4 w-12 bg-slate-50/50"><button onClick={() => onSelectAll(allVisibleIds)} className={`p-2 rounded transition-colors ${isAllSelected ? 'text-blue-600' : 'text-slate-300'}`}>{isAllSelected ? <CheckSquare size={20} /> : <Square size={20} />}</button></th>
                            <th className="p-2 w-1/4">
                                <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1 cursor-pointer hover:text-blue-600" onClick={() => onSort('name')}>品名 / 分類 <SortIcon field="name" config={sortConfig} /></div>
                                <input value={filters.name} onChange={e => setFilters({ ...filters, name: e.target.value })} placeholder="品名で検索..." className="w-full px-2 py-1 text-xs border rounded bg-slate-50 focus:bg-white outline-none focus:ring-1 focus:ring-blue-400" />
                                <input value={filters.category} onChange={e => setFilters({ ...filters, category: e.target.value })} placeholder="分類..." className="w-full mt-1 px-2 py-1 text-xs border rounded bg-slate-50 focus:bg-white outline-none focus:ring-1 focus:ring-blue-400" />
                            </th>
                            <th className="p-2 w-1/4">
                                <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1 cursor-pointer hover:text-blue-600" onClick={() => onSort('model')}>型式 / メーカー <SortIcon field="model" config={sortConfig} /></div>
                                <input value={filters.model} onChange={e => setFilters({ ...filters, model: e.target.value })} placeholder="型式・寸法・規格サイズ..." className="w-full px-2 py-1 text-xs border rounded bg-slate-50 focus:bg-white outline-none focus:ring-1 focus:ring-blue-400" />
                                <div className="flex gap-1 mt-1">
                                    <input value={filters.manufacturer} onChange={e => setFilters({ ...filters, manufacturer: e.target.value })} placeholder="メーカー..." className="flex-1 px-2 py-1 text-xs border rounded bg-slate-50 focus:bg-white outline-none focus:ring-1 focus:ring-blue-400" />
                                    <input value={filters.location} onChange={e => setFilters({ ...filters, location: e.target.value })} placeholder="棚番号..." className="w-20 px-2 py-1 text-xs border rounded bg-slate-50 focus:bg-white outline-none focus:ring-1 focus:ring-blue-400 font-black text-indigo-600" />
                                </div>
                            </th>
                            <th className="p-4 text-[10px] font-black text-slate-400 text-right cursor-pointer hover:text-blue-600" onClick={() => onSort('listPrice')}><div className="flex items-center justify-end gap-1">定価 / 仕入 / 掛率 <SortIcon field="listPrice" config={sortConfig} /></div></th>
                            <th className="p-4 text-[10px] font-black text-blue-600 text-right cursor-pointer hover:text-blue-800" onClick={() => onSort('profitMargin')}><div className="flex items-center justify-end gap-1">{getPriceLabel()} / 粗利 <SortIcon field="profitMargin" config={sortConfig} /></div></th>
                            <th className="p-4 w-24"></th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                        {!isSearchActive ? (
                            <tr>
                                <td colSpan={6} className="py-40 text-center text-slate-300">
                                    <Database size={80} className="mx-auto mb-6 opacity-20" />
                                    <p className="text-sm font-black uppercase tracking-[0.2em] opacity-40 mb-2">表示負荷低減のため初期表示を制限しています</p>
                                    <p className="text-xs font-bold opacity-30">分類を選択、または品名・型式を入力して検索してください</p>
                                </td>
                            </tr>
                        ) : sortedItems.map(item => {
                            const isSelected = selectedIds.has(item.id);
                            const appliedPrice = getAppliedPrice(item, activeCustomer, activeSite, pricingRules);
                            const isIndividual = pricingRules.some(r => r.customerName === activeCustomer && r.materialId === item.id);
                            return (
                                <tr key={item.id} className={`group hover:bg-blue-50/30 transition-colors ${isSelected ? 'bg-blue-50/50' : ''}`}>
                                    <td className="p-4"><button onClick={() => onToggleSelect(item.id)} className={`p-1 rounded transition-colors ${isSelected ? 'text-blue-600' : 'text-slate-200 group-hover:text-slate-300'}`}>{isSelected ? <CheckSquare size={20} /> : <Square size={20} />}</button></td>
                                    <td className="p-2">
                                        <div className="font-bold text-slate-700">{item.name}</div>
                                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">{item.category}</div>
                                    </td>
                                    <td className="p-2">
                                        <div className="font-bold text-slate-600 text-xs font-mono">
                                            {[item.model, item.dimensions, item.size ? `規格: ${item.size}` : ''].filter(Boolean).join(' / ')}
                                        </div>
                                        <div className="flex items-center gap-2 mt-0.5">
                                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{item.manufacturer}</span>
                                            {item.location && <span className="text-[9px] font-black px-1.5 py-0.5 bg-indigo-50 text-indigo-500 rounded border border-indigo-100">{item.location}</span>}
                                        </div>
                                    </td>
                                    <td className="p-4 text-right">
                                        <div className="text-xs font-bold text-slate-400">定: ¥{item.listPrice?.toLocaleString()}</div>
                                        <div className="text-xs font-black text-slate-600 mt-0.5">仕: ¥{item.costPrice?.toLocaleString()}</div>
                                        {item.listPrice > 0 && (
                                            <div className="text-[9px] font-bold text-slate-400 mt-0.5">掛: {((appliedPrice / item.listPrice) * 100).toFixed(1)}%</div>
                                        )}
                                    </td>
                                    <td className="p-4 text-right">
                                        <div className="flex flex-col items-end">
                                            {editingPriceId === item.id ? (
                                                <div className="flex items-center gap-1 animate-in zoom-in-95 duration-150">
                                                    <span className="text-[10px] text-slate-400 font-bold mr-1">¥</span>
                                                    <input
                                                        autoFocus
                                                        type="number"
                                                        value={tempPrice}
                                                        onChange={e => setTempPrice(e.target.value)}
                                                        onKeyDown={e => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handlePriceUpdate(item, tempPrice, false);
                                                            }
                                                            if (e.key === 'Escape') setEditingPriceId(null);
                                                        }}
                                                        onBlur={() => handlePriceUpdate(item, tempPrice, true)}
                                                        className="w-20 px-2 py-1 bg-white border-2 border-blue-400 rounded-lg font-black text-blue-600 outline-none shadow-lg text-sm text-right"
                                                    />
                                                </div>
                                            ) : (
                                                <div 
                                                    onClick={() => {
                                                        if (activeCustomer) {
                                                            const initStr = appliedPrice.toString();
                                                            initialPriceRef.current = initStr;
                                                            setEditingPriceId(item.id);
                                                            setTempPrice(initStr);
                                                        }
                                                    }}
                                                    className={`text-sm font-black transition-all ${isIndividual ? 'text-blue-600 hover:text-blue-700' : 'text-slate-700 hover:text-blue-500'} ${activeCustomer ? 'cursor-pointer hover:scale-105' : ''}`}
                                                >
                                                    <span className="text-[10px] text-slate-400 font-bold mr-1">{activeCustomer ? '適用:' : '標準:'}</span>
                                                    ¥{appliedPrice?.toLocaleString()}
                                                    {isIndividual && <span className="ml-1 text-[8px] bg-blue-100 px-1 rounded">個別</span>}
                                                </div>
                                            )}
                                            {activeCustomer && (
                                                <div className="text-[10px] font-bold text-slate-400 mt-0.5">
                                                    (標準: ¥{item.sellingPrice?.toLocaleString()})
                                                </div>
                                            )}
                                            {(() => {
                                                const cost = item.costPrice || 0;
                                                const profit = appliedPrice - cost;
                                                const isReverseMargin = cost > 0 && appliedPrice > 0 && appliedPrice < cost;
                                                return (
                                                    <div className={`text-[10px] font-bold mt-1 flex items-center justify-end gap-1 ${isReverseMargin ? 'text-rose-600' : 'text-emerald-600'}`}>
                                                        {isReverseMargin && <span className="px-1 py-0.5 rounded bg-rose-100 border border-rose-200 text-[9px] font-black">⚠️ 原価割れ</span>}
                                                        <span>
                                                            利: ¥{profit.toLocaleString()}
                                                            <span className="ml-1 opacity-70">({appliedPrice > 0 ? ((profit / appliedPrice) * 100).toFixed(1) : '0.0'}%)</span>
                                                        </span>
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    </td>
                                    <td className="p-4"><div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity"><button onClick={() => onEdit(item)} className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all" title="編集"><Edit2 size={16} /></button><button onClick={() => onAddToSlip(item, appliedPrice)} className="p-2 text-blue-500 hover:bg-blue-600 hover:text-white rounded-xl transition-all shadow-sm active:scale-95" title="伝票に追加"><Plus size={18} /></button></div></td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
};
