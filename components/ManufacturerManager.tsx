import React, { useState, useMemo } from 'react';
import { X, Search, Plus, Merge, Trash2, Check, AlertTriangle, Building2, ArrowRight, Loader2, ArrowUpDown } from 'lucide-react';
import { MaterialItem, AppSettings } from '../types';
import { normalizeForSearch } from '../services/searchUtils';
import * as storage from '../services/firebaseService';

interface ManufacturerManagerProps {
    isOpen: boolean;
    onClose: () => void;
    items: MaterialItem[];
    settings: AppSettings | null;
    onUpdateManufacturers: (manufacturers: string[]) => Promise<void>;
}

const stripCorpName = (s: string) =>
    normalizeForSearch(s)
        .replace(/株式会社|有限会社|合同会社|\(株\)|（株）|㈱|\(有\)|（有）|㈲/g, '')
        .replace(/[\s\-・.()（）]/g, '');

export const ManufacturerManager: React.FC<ManufacturerManagerProps> = ({
    isOpen,
    onClose,
    items,
    settings,
    onUpdateManufacturers
}) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState<'count' | 'name'>('count');
    const [newMfgName, setNewMfgName] = useState('');
    const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
    const [mergeTargetName, setMergeTargetName] = useState('');
    const [isProcessing, setIsProcessing] = useState(false);
    const [showVariantsPanel, setShowVariantsPanel] = useState(true);

    // 資材マスターの使用件数＋環境設定の登録済みメーカー一覧を合算
    const manufacturerList = useMemo(() => {
        const countMap = new Map<string, number>();
        (settings?.manufacturers || []).forEach(m => {
            const trimmed = (m || '').trim();
            if (trimmed && !countMap.has(trimmed)) {
                countMap.set(trimmed, 0);
            }
        });
        items.forEach(it => {
            const m = (it.manufacturer || '').trim();
            if (m) {
                countMap.set(m, (countMap.get(m) || 0) + 1);
            }
        });
        const list = Array.from(countMap.entries()).map(([name, count]) => ({
            name,
            count,
            isRegistered: (settings?.manufacturers || []).includes(name)
        }));
        if (sortBy === 'count') {
            list.sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name, 'ja')));
        } else {
            list.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
        }
        return list;
    }, [items, settings?.manufacturers, sortBy]);

    // 表記ゆれ・略称候補を自動検出
    const variantGroups = useMemo(() => {
        const names = manufacturerList.map(m => m.name);
        const countLookup = new Map(manufacturerList.map(m => [m.name, m.count]));
        const parent = new Map<string, string>();
        const find = (x: string): string => {
            let root = x;
            while (parent.get(root) !== root) root = parent.get(root)!;
            let cur = x;
            while (cur !== root) {
                const nxt = parent.get(cur)!;
                parent.set(cur, root);
                cur = nxt;
            }
            return root;
        };
        const union = (a: string, b: string) => {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(rb, ra);
        };
        names.forEach(n => parent.set(n, n));

        const cores = names.map(n => ({ name: n, core: stripCorpName(n) }));
        for (let i = 0; i < cores.length; i++) {
            for (let j = i + 1; j < cores.length; j++) {
                const a = cores[i];
                const b = cores[j];
                if (!a.core || !b.core) continue;
                if (a.core === b.core) {
                    union(a.name, b.name);
                } else if (
                    Math.min(a.core.length, b.core.length) >= 2 &&
                    (a.core.startsWith(b.core) || b.core.startsWith(a.core))
                ) {
                    // 例: 「ベン」(株式会社ベン)と「ベンカン」のような2文字一致の別メーカー誤結合を避けるため、
                    // 短い側が2文字以下の場合は「工業/化成/バルブ/ツール/電工/インテック/BM/高級継手」等が付く形に限定
                    const shorter = a.core.length <= b.core.length ? a.core : b.core;
                    const longer = a.core.length <= b.core.length ? b.core : a.core;
                    if (shorter.length >= 3 || /(工業|化成|ﾊﾞﾙﾌﾞ|バルブ|ﾂｰﾙ|ツール|電工|ｲﾝﾃｯｸ|インテック|bm|高級継手)$/.test(longer.slice(shorter.length))) {
                        union(a.name, b.name);
                    }
                }
            }
        }

        const buckets = new Map<string, { name: string; count: number }[]>();
        names.forEach(n => {
            const r = find(n);
            if (!buckets.has(r)) buckets.set(r, []);
            buckets.get(r)!.push({ name: n, count: countLookup.get(n) || 0 });
        });

        return Array.from(buckets.values())
            .filter(g => g.length >= 2)
            .map(g => g.sort((a, b) => b.count - a.count))
            .sort((a, b) => (b[0]?.count || 0) - (a[0]?.count || 0));
    }, [manufacturerList]);

    const filteredList = useMemo(() => {
        const q = normalizeForSearch(searchQuery);
        if (!q) return manufacturerList;
        return manufacturerList.filter(m => normalizeForSearch(m.name).includes(q));
    }, [manufacturerList, searchQuery]);

    const selectedAffectedCount = useMemo(() => {
        const targetTrim = mergeTargetName.trim();
        return manufacturerList
            .filter(m => selectedNames.has(m.name) && m.name !== targetTrim)
            .reduce((sum, m) => sum + m.count, 0);
    }, [manufacturerList, selectedNames, mergeTargetName]);

    if (!isOpen) return null;

    const persistMasterList = async (nextNames: string[]) => {
        const cleaned = Array.from(new Set(nextNames.map(n => n.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ja'));
        await onUpdateManufacturers(cleaned);
    };

    const handleAddManufacturer = async () => {
        const trimmed = newMfgName.trim();
        if (!trimmed) return;
        const normNew = stripCorpName(trimmed);
        const exactExists = manufacturerList.find(m => m.name === trimmed);
        if (exactExists) {
            alert(`「${trimmed}」は既にメーカー一覧に登録されています。`);
            return;
        }
        const similar = manufacturerList.filter(m => stripCorpName(m.name) === normNew);
        if (similar.length > 0) {
            const ok = window.confirm(
                `似た登録済みメーカーがあります：${similar.map(s => `「${s.name}」`).join('、')}\n\n` +
                `それでも新しく「${trimmed}」を追加しますか？`
            );
            if (!ok) return;
        }
        setIsProcessing(true);
        try {
            const currentAll = manufacturerList.map(m => m.name);
            await persistMasterList([...currentAll, trimmed]);
            setNewMfgName('');
        } catch (e: any) {
            alert(`メーカーの追加に失敗しました: ${e?.message || '不明なエラー'}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleDeleteUnused = async (name: string) => {
        if (!window.confirm(`未使用のメーカー「${name}」を一覧から削除しますか？`)) return;
        setIsProcessing(true);
        try {
            const next = manufacturerList.map(m => m.name).filter(n => n !== name);
            await persistMasterList(next);
            setSelectedNames(prev => {
                const copy = new Set(prev);
                copy.delete(name);
                return copy;
            });
        } catch (e: any) {
            alert(`削除に失敗しました: ${e?.message || '不明なエラー'}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleToggleSelect = (name: string) => {
        setSelectedNames(prev => {
            const next = new Set(prev);
            if (next.has(name)) next.delete(name);
            else next.add(name);
            return next;
        });
    };

    const handleQuickSelectVariantGroup = (group: { name: string; count: number }[]) => {
        if (group.length < 2) return;
        const canonical = group[0].name; // 最も使用件数が多い表記を既定の統合先にセット
        const sources = group.slice(1).map(g => g.name);
        setSelectedNames(new Set(sources));
        setMergeTargetName(canonical);
    };

    const handleExecuteMerge = async () => {
        const target = mergeTargetName.trim();
        const sources = Array.from(selectedNames).filter(n => n !== target);
        if (!target) {
            alert('統一先のメーカー名を選択または入力してください。');
            return;
        }
        if (sources.length === 0) {
            alert('統一元となる別のメーカー名を1つ以上選択してください。');
            return;
        }

        const sourceDesc = sources.map(s => {
            const cnt = manufacturerList.find(m => m.name === s)?.count || 0;
            return `・${s}（${cnt}件）`;
        }).join('\n');

        const confirmed = window.confirm(
            `【メーカー名の一括統一】\n\n` +
            `以下のメーカー名をすべて「${target}」に統一します：\n${sourceDesc}\n\n` +
            `対象資材数：${selectedAffectedCount.toLocaleString()} 件\n` +
            `※該当する全資材のメーカー欄が一括で書き換わります。よろしいですか？`
        );
        if (!confirmed) return;

        setIsProcessing(true);
        try {
            const updatedCount = await storage.renameManufacturerInMaterials(sources, target);
            const remainingNames = manufacturerList
                .map(m => m.name)
                .filter(n => !sources.includes(n));
            await persistMasterList([...remainingNames, target]);
            setSelectedNames(new Set());
            setMergeTargetName('');
            alert(`✅ 統一完了！\n${updatedCount.toLocaleString()} 件の資材のメーカー名を「${target}」へ統一しました。`);
        } catch (e: any) {
            alert(`一括統一中にエラーが発生しました: ${e?.message || '不明なエラー'}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleSingleRename = (sourceName: string) => {
        setSelectedNames(new Set([sourceName]));
        setMergeTargetName(sourceName);
    };

    const handleSyncAllToSettings = async () => {
        setIsProcessing(true);
        try {
            await persistMasterList(manufacturerList.map(m => m.name));
            alert(`現在の取り扱いメーカー ${manufacturerList.length} 社を設定へ保存しました。`);
        } catch (e: any) {
            alert(`保存に失敗しました: ${e?.message || '不明なエラー'}`);
        } finally {
            setIsProcessing(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[150] bg-slate-900/75 flex items-center justify-center p-4">
            <div className="bg-white rounded-[2.5rem] shadow-2xl w-full max-w-4xl h-[88vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="p-6 border-b bg-slate-50 flex justify-between items-center shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-11 h-11 bg-teal-600 text-white rounded-2xl flex items-center justify-center shadow-md shrink-0">
                            <Building2 size={22} />
                        </div>
                        <div>
                            <h2 className="text-xl font-black text-slate-900 tracking-tight">取り扱いメーカー管理・表記ゆれ統一</h2>
                            <p className="text-xs text-slate-500 font-bold mt-0.5">
                                登録・使用中メーカー全 {manufacturerList.length} 社（表記ゆれを1つに統合して重複登録を防止）
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isProcessing}
                        className="p-2.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-all disabled:opacity-40"
                    >
                        <X size={22} />
                    </button>
                </div>

                {/* Add & Search Toolbar */}
                <div className="p-4 border-b bg-white flex flex-wrap gap-3 items-center shrink-0">
                    <div className="relative flex-1 min-w-[200px]">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            placeholder="メーカー名で絞り込み..."
                            className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-teal-500 focus:bg-white"
                        />
                    </div>
                    <div className="flex items-center gap-2">
                        <input
                            type="text"
                            value={newMfgName}
                            onChange={e => setNewMfgName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddManufacturer(); } }}
                            placeholder="新しいメーカー名を追加..."
                            className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-teal-500 focus:bg-white w-52"
                        />
                        <button
                            type="button"
                            onClick={handleAddManufacturer}
                            disabled={isProcessing || !newMfgName.trim()}
                            className="px-4 py-2.5 bg-teal-600 text-white rounded-xl text-xs font-black hover:bg-teal-700 disabled:bg-slate-300 flex items-center gap-1.5 shrink-0"
                        >
                            <Plus size={14} /> 追加
                        </button>
                        <button
                            type="button"
                            onClick={() => setSortBy(prev => prev === 'count' ? 'name' : 'count')}
                            className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-black flex items-center gap-1 shrink-0"
                            title="並び順を切り替え"
                        >
                            <ArrowUpDown size={13} /> {sortBy === 'count' ? '件数順' : '名前順'}
                        </button>
                    </div>
                </div>

                {/* Merge Action Bar */}
                {selectedNames.size > 0 && (
                    <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center gap-3 shrink-0">
                        <div className="flex items-center gap-2 text-xs font-black text-amber-900">
                            <Merge size={16} className="text-amber-600 shrink-0" />
                            <span>選択中 {selectedNames.size} 社（対象 {selectedAffectedCount.toLocaleString()} 件）</span>
                        </div>
                        <ArrowRight size={14} className="text-amber-500 shrink-0" />
                        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                            <input
                                type="text"
                                list="canonical-mfg-options"
                                value={mergeTargetName}
                                onChange={e => setMergeTargetName(e.target.value)}
                                placeholder="統一先のメーカー名を選択または入力..."
                                className="flex-1 px-3 py-2 bg-white border-2 border-amber-300 rounded-xl text-sm font-black outline-none focus:border-amber-500"
                            />
                            <datalist id="canonical-mfg-options">
                                {manufacturerList.map(m => (
                                    <option key={m.name} value={m.name} />
                                ))}
                            </datalist>
                        </div>
                        <button
                            type="button"
                            onClick={handleExecuteMerge}
                            disabled={isProcessing || !mergeTargetName.trim()}
                            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black shadow-sm disabled:bg-slate-300 flex items-center gap-1.5 shrink-0"
                        >
                            {isProcessing ? <Loader2 size={14} className="animate-spin" /> : <Merge size={14} />}
                            一括統一を実行
                        </button>
                        <button
                            type="button"
                            onClick={() => { setSelectedNames(new Set()); setMergeTargetName(''); }}
                            disabled={isProcessing}
                            className="px-3 py-2 bg-white border border-amber-200 text-amber-800 rounded-xl text-xs font-bold hover:bg-amber-100"
                        >
                            解除
                        </button>
                    </div>
                )}

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-slate-50/50">
                    {/* Auto-detected variant suggestions */}
                    {variantGroups.length > 0 && (
                        <div className="bg-white border-2 border-amber-200 rounded-2xl overflow-hidden shadow-sm">
                            <button
                                type="button"
                                onClick={() => setShowVariantsPanel(v => !v)}
                                className="w-full px-4 py-3 bg-amber-50/80 flex items-center justify-between text-left"
                            >
                                <div className="flex items-center gap-2">
                                    <AlertTriangle size={16} className="text-amber-600" />
                                    <span className="text-xs font-black text-amber-900">
                                        表記ゆれ・略称の可能性があるメーカー（{variantGroups.length} 組）
                                    </span>
                                </div>
                                <span className="text-[11px] font-bold text-amber-700">
                                    {showVariantsPanel ? '折りたたむ' : '表示する'}
                                </span>
                            </button>
                            {showVariantsPanel && (
                                <div className="divide-y divide-amber-100">
                                    {variantGroups.map((grp, gIdx) => (
                                        <div key={gIdx} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-amber-50/30">
                                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                                {grp.map((entry, idx) => (
                                                    <React.Fragment key={entry.name}>
                                                        {idx > 0 && <span className="text-slate-300 font-bold">/</span>}
                                                        <span className={`px-2 py-0.5 rounded-lg font-bold ${idx === 0 ? 'bg-teal-50 text-teal-800 border border-teal-200' : 'bg-slate-100 text-slate-700'}`}>
                                                            {entry.name} <span className="text-[10px] opacity-70">({entry.count}件)</span>
                                                        </span>
                                                    </React.Fragment>
                                                ))}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleQuickSelectVariantGroup(grp)}
                                                className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-[11px] font-black shrink-0"
                                            >
                                                「{grp[0].name}」へ統合準備
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Full Manufacturer List */}
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                        <div className="px-4 py-2.5 bg-slate-100/70 border-b flex items-center justify-between text-[11px] font-black text-slate-500">
                            <span>メーカー一覧（{filteredList.length} 社表示）— 統合元をチェックして上のバーから一括統一できます</span>
                            <button
                                type="button"
                                onClick={handleSyncAllToSettings}
                                disabled={isProcessing}
                                className="text-teal-700 hover:underline font-black"
                            >
                                一覧を設定へ保存
                            </button>
                        </div>
                        {filteredList.length === 0 ? (
                            <div className="p-10 text-center text-sm font-bold text-slate-400">
                                該当するメーカーが見つかりません
                            </div>
                        ) : (
                            <div className="divide-y divide-slate-100">
                                {filteredList.map(m => {
                                    const isChecked = selectedNames.has(m.name);
                                    return (
                                        <div
                                            key={m.name}
                                            className={`px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 transition-colors ${isChecked ? 'bg-amber-50/60' : ''}`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => handleToggleSelect(m.name)}
                                                className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-all ${isChecked ? 'bg-amber-600 border-amber-600 text-white' : 'border-slate-300 bg-white hover:border-amber-400'}`}
                                            >
                                                {isChecked && <Check size={13} strokeWidth={3} />}
                                            </button>
                                            <span
                                                onClick={() => handleToggleSelect(m.name)}
                                                className="font-bold text-sm text-slate-900 flex-1 cursor-pointer truncate"
                                            >
                                                {m.name}
                                            </span>
                                            <span className={`text-xs font-mono font-black px-2.5 py-0.5 rounded-full shrink-0 ${m.count > 0 ? 'bg-teal-50 text-teal-700 border border-teal-200' : 'bg-slate-100 text-slate-400'}`}>
                                                {m.count.toLocaleString()}件
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => handleSingleRename(m.name)}
                                                disabled={isProcessing}
                                                className="px-2.5 py-1 bg-slate-100 hover:bg-amber-100 hover:text-amber-900 text-slate-600 rounded-lg text-[11px] font-black shrink-0"
                                            >
                                                名称変更・統合
                                            </button>
                                            {m.count === 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteUnused(m.name)}
                                                    disabled={isProcessing}
                                                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg shrink-0"
                                                    title="未使用メーカーを削除"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};
