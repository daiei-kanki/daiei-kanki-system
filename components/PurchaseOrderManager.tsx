
import React, { useState, useEffect, useMemo } from 'react';
import { ShoppingCart, Plus, X, Search, FileText, Printer, Trash2, Edit3, Save, CheckCircle2, Package, AlertTriangle, Send, RotateCcw } from 'lucide-react';
import { PurchaseOrder, MaterialItem, AppSettings, PurchaseOrderItem, POStatus } from '../types';
import * as storage from '../services/firebaseService';
import { normalizeForSearch, filterAndSortItems, getTodayJSTString } from '../services/searchUtils';

interface PurchaseOrderManagerProps {
    masterItems: MaterialItem[];
    settings: AppSettings | null;
    onClose: () => void;
}

export const PurchaseOrderManager: React.FC<PurchaseOrderManagerProps> = ({ masterItems, settings, onClose }) => {
    const [orders, setOrders] = useState<PurchaseOrder[]>([]);
    const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'ordered' | 'received'>('all');
    const [previewScale, setPreviewScale] = useState(0.9);
    const [reslips, setReslips] = useState<any[]>([]);
    const [showReslipImport, setShowReslipImport] = useState(false);
    const [panelSearchQuery, setPanelSearchQuery] = useState('');

    const filteredPanelItems = useMemo(() => {
        if (!panelSearchQuery.trim()) {
            return masterItems.slice(0, 24);
        }
        return filterAndSortItems(masterItems, panelSearchQuery).slice(0, 100);
    }, [masterItems, panelSearchQuery]);

    // Suggestions state
    const [suggestionIdx, setSuggestionIdx] = useState<number | null>(null);
    const [suggestionType, setSuggestionType] = useState<'name' | 'model' | 'dimensions' | null>(null);
    const [query, setQuery] = useState('');

    const { suggestions, totalPOItemMatches } = useMemo(() => {
        if (suggestionIdx === null) return { suggestions: [], totalPOItemMatches: 0 };
        const matches = filterAndSortItems(masterItems, query);
        return {
            suggestions: matches.slice(0, 100),
            totalPOItemMatches: matches.length
        };
    }, [query, masterItems, suggestionIdx]);

    const handleSelect = (idx: number, item: MaterialItem) => {
        handleUpdateItem(idx, {
            id: item.id,
            name: item.name,
            manufacturer: item.manufacturer,
            model: item.model,
            dimensions: item.dimensions,
            unit: item.unit || '個',
            listPrice: item.listPrice || 0,
            costPrice: item.costPrice || 0,
            appliedPrice: item.costPrice || 0,
            category: item.category
        });
        setSuggestionIdx(null);
        setSuggestionType(null);
        setQuery('');
    };

    useEffect(() => {
        const unsubPO = storage.subscribeToPurchaseOrders(setOrders);
        const unsubSlips = storage.subscribeToSlips((allSlips) => {
            setReslips(allSlips.filter(s => s.type === 'reslip' && !s.isHandled));
        });
        return () => { unsubPO(); unsubSlips(); };
    }, []);

    const statusCounts = useMemo(() => ({
        all: orders.length,
        draft: orders.filter(o => o.status === 'draft' || !o.status).length,
        ordered: orders.filter(o => o.status === 'ordered').length,
        received: orders.filter(o => o.status === 'received').length,
    }), [orders]);

    const filteredOrders = useMemo(() => {
        return orders.filter(o => {
            if (statusFilter !== 'all') {
                const st = o.status || 'draft';
                if (st !== statusFilter) return false;
            }
            return (
                (o.supplierName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                (o.note || '').toLowerCase().includes(searchQuery.toLowerCase())
            );
        });
    }, [orders, searchQuery, statusFilter]);

    const getStatusLabel = (status?: POStatus) => {
        if (status === 'received') return '入荷済';
        if (status === 'ordered') return '注文済(入荷待ち)';
        if (status === 'cancelled') return 'キャンセル';
        return '下書き';
    };

    const getStatusBadgeClass = (status?: POStatus) => {
        if (status === 'received') return 'bg-blue-100 text-blue-700';
        if (status === 'ordered') return 'bg-emerald-100 text-emerald-700';
        if (status === 'cancelled') return 'bg-rose-100 text-rose-700';
        return 'bg-slate-100 text-slate-700';
    };

    const isNewDraft = Boolean(selectedOrder && !selectedOrder.id);

    const safeNum = (val: unknown): number => {
        if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
        if (typeof val === 'string' && val.trim() !== '') {
            const n = parseFloat(val);
            return Number.isFinite(n) ? n : 0;
        }
        return 0;
    };

    const hasDraftContent = (order: PurchaseOrder | null) => {
        if (!order) return false;
        const hasSupplier = Boolean((order.supplierName || '').trim() && order.supplierName !== '新規仕入先');
        const hasItems = order.items.some(i => Boolean(i.name?.trim() || i.model?.trim() || i.dimensions?.trim() || safeNum(i.quantity) || safeNum(i.costPrice)));
        const hasNote = Boolean((order.note || '').trim());
        return hasSupplier || hasItems || hasNote;
    };

    const hasUnsavedChanges = (): boolean => {
        if (!selectedOrder || !isEditing) return false;
        if (isNewDraft) return hasDraftContent(selectedOrder);
        const saved = orders.find(o => o.id === selectedOrder.id);
        if (!saved) return true;
        return (
            (saved.supplierName || '') !== (selectedOrder.supplierName || '') ||
            (saved.note || '') !== (selectedOrder.note || '') ||
            (saved.orderDate || '') !== (selectedOrder.orderDate || '') ||
            JSON.stringify(saved.items || []) !== JSON.stringify(selectedOrder.items || [])
        );
    };

    const handleCancelEdit = () => {
        if (!selectedOrder) {
            setIsEditing(false);
            return;
        }
        if (isNewDraft) {
            if (hasDraftContent(selectedOrder) && !window.confirm('未保存の新規発注書を破棄しますか？')) return;
            setSelectedOrder(null);
            setIsEditing(false);
            return;
        }
        if (hasUnsavedChanges() && !window.confirm('編集中の変更を破棄して元に戻しますか？')) {
            return;
        }
        const saved = orders.find(o => o.id === selectedOrder.id);
        if (saved) {
            setSelectedOrder(saved);
        }
        setIsEditing(false);
    };

    const handleSelectOrder = (o: PurchaseOrder) => {
        if (selectedOrder?.id === o.id && !isNewDraft) return;
        if (isEditing && hasUnsavedChanges()) {
            if (!window.confirm('編集中の内容は保存されていません。破棄して別の発注書を開きますか？')) return;
        }
        setSelectedOrder(o);
        setIsEditing(false);
    };

    const handleDeleteOrder = async () => {
        if (!selectedOrder || !selectedOrder.id) return;
        if (!window.confirm('この発注書を削除しますか？')) return;
        try {
            await storage.deletePurchaseOrder(selectedOrder.id);
            setSelectedOrder(null);
            setIsEditing(false);
        } catch (err) {
            console.error('Delete PO Error:', err);
            alert('発注書の削除中にエラーが発生しました。');
        }
    };

    const handleCloseModal = () => {
        if (isEditing && hasUnsavedChanges()) {
            if (!window.confirm('編集中の内容は保存されていません。破棄して画面を閉じますか？')) return;
        }
        onClose();
    };

    const handleNewOrder = () => {
        // すでに未保存の新規下書きを開いている場合：未入力なら二重押しを無視、入力ありなら確認
        if (isNewDraft) {
            if (!hasDraftContent(selectedOrder)) return;
            if (!window.confirm('作成中の未保存の発注書を破棄して、新しく作り直しますか？')) return;
        } else if (isEditing) {
            if (!window.confirm('編集中の内容は保存されていません。破棄して新規発注書を作成しますか？')) return;
        }
        const today = getTodayJSTString();
        const newDraft: PurchaseOrder = {
            id: '',
            supplierName: '',
            status: 'draft',
            orderDate: today,
            items: [],
            totalAmount: 0,
            taxAmount: 0,
            grandTotal: 0,
            createdAt: Date.now(),
            date: today,
            customerName: '自社在庫',
            deliveryTime: 'none',
            deliveryDestination: 'none'
        };
        setSelectedOrder(newDraft);
        setIsEditing(true);
    };

    const handleUpdateMeta = (data: Partial<PurchaseOrder>) => {
        if (!selectedOrder) return;
        setSelectedOrder({ ...selectedOrder, ...data });
    };

    const handleUpdateItem = (idx: number, data: Partial<PurchaseOrderItem>) => {
        if (!selectedOrder) return;
        const newItems = [...selectedOrder.items];

        // 行が足りない場合は空のアイテムで埋める
        while (newItems.length <= idx) {
            newItems.push({
                id: '',
                category: 'その他',
                name: '',
                model: '',
                dimensions: '',
                quantity: 0,
                unit: '個',
                location: '',
                listPrice: 0,
                sellingPrice: 0,
                costPrice: 0,
                updatedAt: Date.now(),
                appliedPrice: 0
            });
        }

        newItems[idx] = { ...newItems[idx], ...data };
        recalculate(newItems);
    };

    const handleAddItem = (item: any) => {
        if (!selectedOrder) return;
        const newItem: PurchaseOrderItem = {
            ...item,
            quantity: item.quantity || 1,
            appliedPrice: item.costPrice || 0,
            costPrice: item.costPrice || 0
        };
        const newItems = [...selectedOrder.items, newItem];
        recalculate(newItems);
    };

    const handleDeleteItem = (idx: number) => {
        if (!selectedOrder) return;
        const newItems = selectedOrder.items.filter((_, i) => i !== idx);
        recalculate(newItems);
    };

    const recalculate = (items: PurchaseOrderItem[]) => {
        const sanitizedItems = items.map(i => {
            const q = safeNum(i.quantity);
            const c = safeNum(i.costPrice);
            return { ...i, quantity: q, costPrice: c, appliedPrice: c };
        });
        const total = sanitizedItems.reduce((s, i) => s + Math.round(i.costPrice * i.quantity), 0);
        const tax = Math.round(total * 0.1);
        setSelectedOrder(prev => prev ? {
            ...prev,
            items: sanitizedItems,
            totalAmount: total,
            taxAmount: tax,
            grandTotal: total + tax
        } : null);
    };

    const handleRegisterToMaster = async (idx: number, item: PurchaseOrderItem) => {
        if (!item.name) return alert('品名を入力してください');
        if (window.confirm(`${item.name} (${item.model}) を資材マスターに登録しますか？`)) {
            const materialData: Omit<MaterialItem, 'id' | 'updatedAt'> = {
                name: item.name,
                model: item.model || '',
                dimensions: item.dimensions || '',
                manufacturer: item.manufacturer || '',
                category: item.category || 'その他',
                unit: item.unit || '個',
                costPrice: item.costPrice || 0,
                listPrice: item.listPrice || 0,
                sellingPrice: item.sellingPrice || 0,
                quantity: 0, // 在庫は0で登録
                location: '',
                notes: '発注書から自動登録'
            };
            const newId = await storage.addMaterial(materialData);
            handleUpdateItem(idx, { id: newId });
            alert('資材マスターに登録しました。これで入荷時に在庫が反映されます。');
        }
    };

    const handleSave = async () => {
        if (!selectedOrder || isSaving) return;
        const trimmedSupplier = (selectedOrder.supplierName || '').trim();
        if (!trimmedSupplier) {
            alert('仕入先名を入力してください。');
            return;
        }
        const validItemCount = selectedOrder.items.filter(
            i => Boolean(i.name?.trim() || i.model?.trim() || i.dimensions?.trim() || (Number.isFinite(i.quantity) && i.quantity > 0))
        ).length;
        if (validItemCount === 0) {
            if (!window.confirm('明細が1件も入力されていません。このまま発注書を保存しますか？')) {
                return;
            }
        }

        setIsSaving(true);
        try {
            const sanitizedItems = selectedOrder.items.map(i => {
                const q = safeNum(i.quantity);
                const c = safeNum(i.costPrice);
                return { ...i, quantity: q, costPrice: c, appliedPrice: c };
            });
            const total = sanitizedItems.reduce((s, i) => s + Math.round(i.costPrice * i.quantity), 0);
            const tax = Math.round(total * 0.1);
            const normalizedOrder: PurchaseOrder = {
                ...selectedOrder,
                supplierName: trimmedSupplier,
                items: sanitizedItems,
                totalAmount: total,
                taxAmount: tax,
                grandTotal: total + tax
            };

            if (!selectedOrder.id) {
                const { id: _unused, ...payload } = {
                    ...normalizedOrder,
                    createdAt: Date.now()
                };
                const newId = await storage.addPurchaseOrder(payload);
                setSelectedOrder({ ...payload, id: newId });
            } else {
                await storage.updatePurchaseOrder(selectedOrder.id, normalizedOrder);
                setSelectedOrder(normalizedOrder);
            }
            setIsEditing(false);
        } catch (err) {
            console.error('Save PO Error:', err);
            alert('発注書の保存中にエラーが発生しました。');
        } finally {
            setIsSaving(false);
        }
    };

    const handleChangeStatus = async (newStatus: POStatus, skipConfirm = false) => {
        if (!selectedOrder || !selectedOrder.id || isSaving) return;
        const confirmMessages: Partial<Record<POStatus, string>> = {
            ordered: 'この発注書を「注文済（入荷待ち）」にしますか？',
            draft: 'この発注書を「下書き」に戻しますか？',
            cancelled: 'この発注書を「キャンセル」にしますか？',
        };
        if (!skipConfirm && confirmMessages[newStatus]) {
            if (!window.confirm(confirmMessages[newStatus])) return;
        }
        setIsSaving(true);
        try {
            const updated: PurchaseOrder = { ...selectedOrder, status: newStatus };
            await storage.updatePurchaseOrder(selectedOrder.id, updated);
            setSelectedOrder(updated);
        } catch (err) {
            console.error('Update PO Status Error:', err);
            alert('ステータスの更新中にエラーが発生しました。');
        } finally {
            setIsSaving(false);
        }
    };

    const handlePrint = () => {
        setPreviewScale(1);
        const shouldAskOrdered = Boolean(selectedOrder?.id && !isEditing && (selectedOrder.status === 'draft' || !selectedOrder.status));
        setTimeout(() => {
            window.print();
            setPreviewScale(0.9);
            if (shouldAskOrdered) {
                if (window.confirm('発注書を印刷しました。ステータスを「注文済（入荷待ち）」に変更しますか？')) {
                    handleChangeStatus('ordered', true);
                }
            }
        }, 100);
    };

    const handleReceive = async () => {
        if (!selectedOrder) return;
        if (selectedOrder.status === 'received') return alert('既に完了しています');

        const unregisteredItems = selectedOrder.items.filter(i => i.name && !i.id && safeNum(i.quantity) > 0);
        if (unregisteredItems.length > 0) {
            alert(`警告: ${unregisteredItems.length}件の商品がマスター未登録です。これらは在庫数に反映されません。`);
        }

        if (window.confirm('入荷完了として確定し、在庫数を自動更新しますか？')) {
            const itemsToReceive = selectedOrder.items
                .filter(i => i.id && safeNum(i.quantity) > 0)
                .map(i => ({ id: i.id, quantity: safeNum(i.quantity) }));

            if (itemsToReceive.length === 0) {
                return alert('在庫更新対象の商品がありません（全てマスター未登録、または数量0回です）');
            }

            try {
                await storage.receivePurchaseOrderItems(itemsToReceive);
                await storage.updatePurchaseOrder(selectedOrder.id, { ...selectedOrder, status: 'received' });
                setSelectedOrder({ ...selectedOrder, status: 'received' });
                alert(`${itemsToReceive.length}件の資材の在庫を更新しました。`);
            } catch (err) {
                console.error("Receive Error:", err);
                alert('在庫更新中にエラーが発生しました。');
            }
        }
    };

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[150] flex items-center justify-center p-4 fixed-overlay">
            <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-7xl h-[90vh] flex flex-col overflow-hidden modal-content-wrapper">
                <div className="p-6 border-b flex justify-between items-center bg-slate-50/50 no-print">
                    <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-2xl flex items-center justify-center">
                            <ShoppingCart size={24} />
                        </div>
                        <div>
                            <h2 className="text-2xl font-black text-slate-900">発注・入荷管理</h2>
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">PURCHASE ORDER SYSTEM</p>
                        </div>
                    </div>
                    <button onClick={handleCloseModal} className="p-2 hover:bg-slate-100 rounded-xl transition-all"><X size={28} /></button>
                </div>

                <style dangerouslySetInnerHTML={{
                    __html: `
                    @media print {
                         @page { margin: 0; size: A4; }
                         body { background: white !important; }
                         .no-print { display: none !important; }
                         .fixed-overlay { position: static !important; background: white !important; padding: 0 !important; width: auto !important; height: auto !important; overflow: visible !important; }
                         .modal-content-wrapper { position: static !important; width: 100% !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: none !important; box-shadow: none !important; overflow: visible !important; }
                         .paper-content { transform: none !important; margin: 0 auto !important; padding: 15mm !important; box-shadow: none !important; position: static !important; }
                         .content-area { padding: 0 !important; background: white !important; overflow: visible !important; }
                    }
                `}} />

                <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
                    {/* List */}
                    <div className="w-full md:w-1/3 border-r bg-slate-50 flex flex-col overflow-hidden no-print">
                        <div className="p-4 border-b bg-white space-y-3">
                            <button onClick={handleNewOrder} className="w-full flex items-center justify-center gap-2 bg-emerald-600 text-white py-3 rounded-2xl text-xs font-black shadow-lg">
                                <Plus size={18} /> 新規発注作成
                            </button>
                            <div className="relative">
                                <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
                                <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="発注先・メモで検索..." className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none" />
                            </div>
                            <div className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-xl">
                                {([
                                    { key: 'all', label: '全て', count: statusCounts.all },
                                    { key: 'draft', label: '下書き', count: statusCounts.draft },
                                    { key: 'ordered', label: '入荷待', count: statusCounts.ordered },
                                    { key: 'received', label: '入荷済', count: statusCounts.received },
                                ] as const).map(tab => (
                                    <button
                                        key={tab.key}
                                        onClick={() => setStatusFilter(tab.key)}
                                        className={`py-1.5 px-1 rounded-lg text-[10px] font-black transition-all flex flex-col items-center leading-tight ${statusFilter === tab.key
                                            ? tab.key === 'ordered'
                                                ? 'bg-emerald-600 text-white shadow-sm'
                                                : 'bg-white text-slate-900 shadow-sm'
                                            : 'text-slate-500 hover:text-slate-700'
                                            }`}
                                    >
                                        <span>{tab.label}</span>
                                        <span className={`text-[9px] font-mono ${statusFilter === tab.key ? (tab.key === 'ordered' ? 'text-emerald-100' : 'text-slate-500') : 'text-slate-400'}`}>
                                            ({tab.count})
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 space-y-3">
                            {filteredOrders.length === 0 ? (
                                <div className="py-12 text-center text-slate-400 text-xs font-bold">
                                    該当する発注書はありません
                                </div>
                            ) : (
                                filteredOrders.map(o => (
                                    <div
                                        key={o.id}
                                        onClick={() => handleSelectOrder(o)}
                                        className={`p-4 rounded-2xl border transition-all cursor-pointer ${selectedOrder?.id === o.id ? 'bg-emerald-50 border-emerald-300 shadow-md' : 'bg-white hover:border-emerald-200 shadow-sm'}`}
                                    >
                                        <div className="flex justify-between items-start mb-2">
                                            <span className="text-[10px] font-black text-slate-400 font-mono">#{o.id.slice(-6).toUpperCase()}</span>
                                            <span className={`text-[9px] font-black px-2 py-0.5 rounded-full ${getStatusBadgeClass(o.status)}`}>
                                                {getStatusLabel(o.status)}
                                            </span>
                                        </div>
                                        <h4 className="font-black text-slate-900 text-sm truncate">{o.supplierName}</h4>
                                        <div className="mt-3 flex justify-between items-end">
                                            <span className="text-[10px] text-slate-400 font-bold">{o.orderDate}</span>
                                            <span className="text-sm font-black text-emerald-600 font-mono">¥{safeNum(o.grandTotal).toLocaleString()}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    {/* Content */}
                    <div className="flex-1 bg-slate-200/50 overflow-auto flex flex-col items-center py-8 px-4 content-area">
                        {selectedOrder ? (
                            <div className="space-y-6 w-full flex flex-col items-center">
                                {/* Top Actions */}
                                <div className="flex justify-between items-center bg-white p-4 rounded-2xl shadow-xl w-full max-w-[210mm] no-print">
                                    <div className="flex flex-wrap items-center gap-2">
                                        {isEditing ? (
                                            <>
                                                <button onClick={handleSave} disabled={isSaving} className="bg-emerald-600 text-white px-6 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg disabled:opacity-50"><Save size={18} /> {isSaving ? '保存中...' : '保存'}</button>
                                                <button
                                                    onClick={handleCancelEdit}
                                                    disabled={isSaving}
                                                    className="bg-slate-100 px-6 py-2 rounded-xl text-xs font-black disabled:opacity-50"
                                                >
                                                    キャンセル
                                                </button>
                                                {isNewDraft && (
                                                    <span className="self-center text-[10px] font-black text-amber-700 bg-amber-100 px-2.5 py-1 rounded-full">未保存（保存を押すまで一覧に残りません）</span>
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <span className={`text-[11px] font-black px-3 py-1.5 rounded-xl ${getStatusBadgeClass(selectedOrder.status)}`}>
                                                    {getStatusLabel(selectedOrder.status)}
                                                </span>
                                                <button onClick={() => setIsEditing(true)} className="bg-slate-900 text-white px-5 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg"><Edit3 size={16} /> 編集</button>
                                                {selectedOrder.id && (selectedOrder.status === 'draft' || !selectedOrder.status) && (
                                                    <button
                                                        onClick={() => handleChangeStatus('ordered')}
                                                        disabled={isSaving}
                                                        className="bg-emerald-600 text-white px-5 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg hover:bg-emerald-700 disabled:opacity-50"
                                                    >
                                                        <Send size={16} /> 注文済みにする
                                                    </button>
                                                )}
                                                {selectedOrder.id && selectedOrder.status === 'ordered' && (
                                                    <button
                                                        onClick={() => handleChangeStatus('draft')}
                                                        disabled={isSaving}
                                                        className="bg-slate-100 text-slate-700 px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 hover:bg-slate-200 disabled:opacity-50"
                                                    >
                                                        <RotateCcw size={15} /> 下書きに戻す
                                                    </button>
                                                )}
                                                {selectedOrder.id && selectedOrder.status !== 'received' && selectedOrder.status !== 'cancelled' && (
                                                    <button onClick={handleReceive} disabled={isSaving} className="bg-blue-600 text-white px-5 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg hover:bg-blue-700 disabled:opacity-50"><CheckCircle2 size={16} /> 入荷完了処理</button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                    <div className="flex gap-2 text-slate-400">
                                        <button onClick={handlePrint} title="印刷" className="p-2 hover:bg-slate-100 rounded-xl"><Printer size={24} /></button>
                                        {selectedOrder.id && (
                                            <button onClick={handleDeleteOrder} title="削除" className="p-2 hover:bg-rose-50 text-rose-500 rounded-xl"><Trash2 size={24} /></button>
                                        )}
                                    </div>
                                </div>

                                {/* Paper Wrapper */}
                                <div
                                    className="bg-white shadow-2xl p-[15mm] box-border relative print:shadow-none print:p-0 flex flex-col shrink-0 paper-content"
                                    style={{ width: '210mm', minHeight: '297mm', transform: `scale(${previewScale})`, origin: 'top center' }}
                                >
                                    {/* Paper Header */}
                                    <div className="flex justify-between items-end border-b-2 border-slate-900 pb-2 mb-4">
                                        <h1 className="text-3xl font-serif font-black tracking-[0.5em]">御発注書</h1>
                                        <div className="text-right font-mono text-xs">
                                            <p className="font-bold">No. {selectedOrder.id ? selectedOrder.id.slice(-8).toUpperCase() : '未保存'}</p>
                                            <p>{selectedOrder.orderDate}</p>
                                        </div>
                                    </div>

                                    <div className="flex justify-between items-start mb-4">
                                        <div className="w-[60%] border-b-2 border-slate-900 pb-2">
                                            <div className="text-[10px] font-black text-slate-400 mb-1">仕入先御中</div>
                                            {isEditing ? (
                                                <input value={selectedOrder.supplierName} onChange={e => handleUpdateMeta({ supplierName: e.target.value })} placeholder="仕入先名を入力..." className="w-full text-xl font-black border-none bg-slate-50 rounded px-2" />
                                            ) : (
                                                <h2 className="text-2xl font-black underline underline-offset-4">{selectedOrder.supplierName} 御中</h2>
                                            )}
                                        </div>
                                        <div className="w-[35%] text-right text-[10px]">
                                            <h3 className="text-sm font-bold mb-1">{settings?.companyName}</h3>
                                            <p>〒{settings?.postalCode} {settings?.address}</p>
                                            <p className="mt-1 font-bold text-slate-600">TEL: {settings?.phone} / FAX: {settings?.fax}</p>
                                            <p className="font-black mt-1">登録番号: {settings?.invoiceNumber}</p>
                                        </div>
                                    </div>

                                    <div className="mb-6 bg-slate-50 p-4 border-2 border-slate-900 flex justify-between items-center shadow-sm">
                                        <div>
                                            <span className="text-xs font-black text-slate-500 uppercase tracking-widest mr-4">御発注金額合計 (税込)</span>
                                            <span className="text-4xl font-mono font-black text-slate-900">¥{safeNum(selectedOrder.grandTotal).toLocaleString()}-</span>
                                        </div>
                                        <div className="text-right text-[10px] font-bold text-slate-500">
                                            税抜合計: ¥{safeNum(selectedOrder.totalAmount).toLocaleString()}<br />
                                            消費税(10%): ¥{safeNum(selectedOrder.taxAmount).toLocaleString()}
                                        </div>
                                    </div>

                                    {/* Table */}
                                    <table className="w-full border-collapse table-fixed text-[10px] border-2 border-slate-900">
                                        <thead>
                                            <tr className="bg-slate-100 border-b-2 border-slate-900">
                                                <th className="py-1 px-1 w-[5%] border-r border-slate-900 text-center">No</th>
                                                <th className="py-1 px-2 text-left border-r border-slate-900 w-[40%]">品名 / メーカー</th>
                                                <th className="py-1 px-2 text-left border-r border-slate-900 w-[25%]">型式 / 寸法</th>
                                                <th className="py-1 px-2 text-right w-[10%] border-r border-slate-900">数量</th>
                                                <th className="py-1 px-2 text-right w-[10%] border-r border-slate-900">単価</th>
                                                <th className="py-1 px-2 text-right w-[10%]">金額</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {Array.from({ length: 16 }).map((_, idx) => {
                                                const item = selectedOrder.items[idx];
                                                const safeQty = safeNum(item?.quantity);
                                                const safeCost = safeNum(item?.costPrice);
                                                const hasRowContent = Boolean(item && (item.name?.trim() || item.model?.trim() || item.dimensions?.trim() || safeQty > 0 || safeCost > 0));
                                                const amount = hasRowContent ? Math.round(safeCost * safeQty) : 0;
                                                return (
                                                    <tr key={idx} className={`${idx === 15 ? '' : 'border-b'} h-[10mm] border-slate-200 relative ${suggestionIdx === idx ? 'z-[100]' : ''}`}>
                                                        <td className="text-center border-r border-slate-900">{idx + 1}</td>
                                                        <td className={`px-2 border-r border-slate-900 font-bold relative group/cell ${suggestionIdx === idx ? 'z-[100]' : ''}`}>
                                                            {isEditing ? (
                                                                <div className="flex flex-col relative">
                                                                    <div className="flex items-center gap-1">
                                                                        <input
                                                                            value={item?.name || ''}
                                                                            onChange={e => { handleUpdateItem(idx, { name: e.target.value }); setQuery(e.target.value); }}
                                                                            onFocus={e => { setSuggestionIdx(idx); setSuggestionType('name'); setQuery(e.target.value); }}
                                                                            className="w-full bg-transparent border-none text-[11px] font-bold outline-none"
                                                                            placeholder="品名を入力..."
                                                                        />
                                                                        {item?.name && !item.id && (
                                                                            <button
                                                                                onClick={() => handleRegisterToMaster(idx, item)}
                                                                                title="マスターへ登録"
                                                                                className="no-print p-1 bg-emerald-100 text-emerald-700 rounded-md hover:bg-emerald-200 transition-colors"
                                                                            >
                                                                                <Plus size={10} strokeWidth={3} />
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    {item?.manufacturer && <div className="text-[7px] text-slate-400 font-normal truncate leading-none mt-0.5">{item.manufacturer}</div>}
                                                                    {suggestionIdx === idx && suggestions.length > 0 && (
                                                                        <div className="absolute top-[80%] left-0 z-[300] bg-white border-2 border-emerald-500 rounded-xl shadow-2xl w-96 max-h-64 overflow-auto mt-1 no-print">
                                                                            <div className="sticky top-0 bg-slate-100 border-b px-3 py-1.5 flex justify-between items-center text-[9px] font-bold text-slate-500 z-10">
                                                                                <span>全{masterItems.length.toLocaleString()}件の資材から検索中 ({totalPOItemMatches.toLocaleString()}件一致)</span>
                                                                            </div>
                                                                            {suggestions.map((s, i) => (
                                                                                <div key={i} onClick={() => handleSelect(idx, s)} className="px-3 py-2 hover:bg-emerald-50 cursor-pointer border-b last:border-b-0">
                                                                                    <div className="font-black text-[12px] text-slate-800">{s.name}</div>
                                                                                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">{s.manufacturer} / {s.model} {s.dimensions}</div>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <div>
                                                                    <div>{item?.name || ''}</div>
                                                                    {item?.manufacturer && <div className="text-[8px] text-slate-500 font-normal leading-tight">{item.manufacturer}</div>}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className={`px-2 border-r border-slate-900 ${suggestionIdx === idx ? 'z-[100]' : ''}`}>
                                                            {isEditing ? (
                                                                <div className="flex flex-col relative">
                                                                    <input
                                                                        value={item?.model || ''}
                                                                        onChange={e => { handleUpdateItem(idx, { model: e.target.value }); setQuery(e.target.value); }}
                                                                        onFocus={e => { setSuggestionIdx(idx); setSuggestionType('model'); setQuery(e.target.value); }}
                                                                        className="w-full bg-transparent border-none text-[9px] outline-none"
                                                                        placeholder="型式"
                                                                    />
                                                                    <input
                                                                        value={item?.dimensions || ''}
                                                                        onChange={e => { handleUpdateItem(idx, { dimensions: e.target.value }); setQuery(e.target.value); }}
                                                                        onFocus={e => { setSuggestionIdx(idx); setSuggestionType('dimensions'); setQuery(e.target.value); }}
                                                                        className="w-full bg-transparent border-none text-[9px] outline-none"
                                                                        placeholder="寸法"
                                                                    />
                                                                </div>
                                                            ) : (
                                                                item ? `${item.model || ''} ${item.dimensions || ''}` : ''
                                                            )}
                                                        </td>
                                                        <td className="px-2 text-right border-r border-slate-900 font-mono">
                                                            {isEditing ? (
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    value={item && Number.isFinite(item.quantity) && item.quantity !== 0 ? item.quantity : ''}
                                                                    onChange={e => {
                                                                        const raw = e.target.value;
                                                                        const parsed = raw === '' ? 0 : parseFloat(raw);
                                                                        handleUpdateItem(idx, { quantity: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 });
                                                                    }}
                                                                    className="w-full text-right bg-transparent border-none"
                                                                />
                                                            ) : (
                                                                hasRowContent ? safeQty.toLocaleString() : ''
                                                            )}
                                                        </td>
                                                        <td className="px-2 text-right border-r border-slate-900 font-mono">
                                                            {isEditing ? (
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    value={item && Number.isFinite(item.costPrice) && item.costPrice !== 0 ? item.costPrice : ''}
                                                                    onChange={e => {
                                                                        const raw = e.target.value;
                                                                        const parsed = raw === '' ? 0 : parseFloat(raw);
                                                                        handleUpdateItem(idx, { costPrice: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 });
                                                                    }}
                                                                    className="w-full text-right bg-transparent border-none"
                                                                />
                                                            ) : (
                                                                hasRowContent ? `¥${safeCost.toLocaleString()}` : ''
                                                            )}
                                                        </td>
                                                        <td className="px-2 text-right font-mono font-bold">
                                                            {hasRowContent ? `¥${amount.toLocaleString()}` : ''}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>

                                    <div className="mt-auto pt-6 flex justify-between items-end gap-4">
                                        <div className="flex-grow">
                                            <div className="text-[9px] text-slate-500 font-bold p-3 border rounded bg-slate-50 min-h-[80px]">
                                                <div className="uppercase tracking-widest text-slate-400 mb-1 font-black">備考・特記事項</div>
                                                {isEditing ? (
                                                    <textarea value={selectedOrder.note || ''} onChange={e => handleUpdateMeta({ note: e.target.value })} className="w-full h-12 bg-transparent border-none text-[10px]" />
                                                ) : (
                                                    <div className="whitespace-pre-wrap">{selectedOrder.note}</div>
                                                )}
                                            </div>
                                        </div>
                                        <div className="w-48 text-right text-[8px] font-bold text-slate-400 font-mono">
                                            Generated by Piping Materials Manager Pro<br />
                                            Original ID: {selectedOrder.id || '（保存時に採番）'}
                                        </div>
                                    </div>
                                </div>

                                {isEditing && (
                                    <div className="w-full max-w-[210mm] mt-4 space-y-4 no-print">
                                        <div className="bg-white p-6 rounded-3xl shadow-xl border border-slate-200">
                                            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                                                <div className="flex items-center gap-2">
                                                    <h3 className="text-sm font-black flex items-center gap-2"><Package size={16} /> 資材をクイック追加</h3>
                                                    <span className="text-[10px] text-slate-400 font-bold bg-slate-100 px-2 py-0.5 rounded-full">
                                                        {filteredPanelItems.length}件表示
                                                    </span>
                                                </div>
                                                <button
                                                    onClick={() => setShowReslipImport(true)}
                                                    className="flex items-center gap-2 bg-rose-500 text-white px-4 py-2 rounded-xl text-[10px] font-black hover:bg-rose-600 transition-all shadow-md active:scale-95 shrink-0"
                                                >
                                                    <AlertTriangle size={14} /> 欠品・未納リストから引用 ({reslips.length})
                                                </button>
                                            </div>

                                            {/* パネル内リアルタイム検索バー */}
                                            <div className="relative mb-4">
                                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                                                <input
                                                    type="text"
                                                    value={panelSearchQuery}
                                                    onChange={e => setPanelSearchQuery(e.target.value)}
                                                    placeholder="品名・型式・メーカー名等で検索..."
                                                    className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-emerald-500 focus:bg-white transition-all"
                                                />
                                                {panelSearchQuery && (
                                                    <button
                                                        onClick={() => setPanelSearchQuery('')}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                )}
                                            </div>

                                            <div className="max-h-60 overflow-y-auto custom-scrollbar pr-1">
                                                {filteredPanelItems.length === 0 ? (
                                                    <div className="py-8 text-center text-slate-400 text-xs font-bold">
                                                        該当する資材が見つかりません
                                                    </div>
                                                ) : (
                                                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                                                        {filteredPanelItems.map(mi => (
                                                            <button
                                                                key={mi.id}
                                                                onClick={() => handleAddItem(mi)}
                                                                className="text-left p-2.5 bg-slate-50 border border-slate-200 rounded-xl hover:border-emerald-500 hover:bg-white transition-all group"
                                                            >
                                                                <div className="font-bold text-[10px] truncate group-hover:text-emerald-600 tracking-tighter">{mi.name}</div>
                                                                <div className="text-slate-400 text-[8px] font-mono truncate">{mi.model || mi.dimensions || '規格なし'} / ¥{(mi.costPrice || 0).toLocaleString()}</div>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="flex-1 flex flex-col items-center justify-center text-slate-300">
                                <FileText size={100} strokeWidth={1} />
                                <p className="mt-4 font-black uppercase tracking-[0.4em] text-sm">Select or Create Purchase Order</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Reslip Import Modal */}
            {showReslipImport && (
                <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="p-4 border-b flex justify-between items-center bg-rose-50">
                            <h3 className="font-black text-rose-700 flex items-center gap-2"><AlertTriangle size={18} /> 欠品未納資材の引用</h3>
                            <button onClick={() => setShowReslipImport(false)} className="p-1 hover:bg-rose-100 rounded-lg"><X size={20} /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 space-y-4">
                            {reslips.length === 0 ? (
                                <div className="py-20 text-center text-slate-300 font-bold uppercase tracking-widest text-xs">現在、未納資材はありません</div>
                            ) : (
                                reslips.map(slip => (
                                    <div key={slip.id} className="border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                                        <div className="bg-slate-50 px-4 py-2 text-[10px] font-black flex justify-between border-b text-slate-500">
                                            <span>伝票: {slip.slipNumber} <span className="mx-2">|</span> {slip.customerName} 様</span>
                                            <div className="flex items-center gap-3">
                                                <span>{slip.date}</span>
                                                <button
                                                    onClick={() => { if (window.confirm('この欠品伝票を処理済みとしてリストから外しますか？')) storage.markSlipAsHandled(slip.id); }}
                                                    className="text-rose-600 hover:text-rose-800 font-black hover:underline px-2 py-0.5 rounded transition-all"
                                                >
                                                    処理完了として隠す
                                                </button>
                                            </div>
                                        </div>
                                        <div className="p-2 divide-y">
                                            {slip.items.map((item: any, i: number) => (
                                                <div key={i} className="flex justify-between items-center py-3 px-2 hover:bg-slate-50 transition-colors group">
                                                    <div className="flex flex-col">
                                                        <span className="text-[11px] font-bold text-slate-700">{item.name}</span>
                                                        <span className="text-[9px] text-slate-400">{item.model} {item.dimensions}</span>
                                                    </div>
                                                    <div className="flex items-center gap-4">
                                                        <div className="text-right">
                                                            <div className="text-[11px] font-black text-rose-600">未納数: {item.quantity} {item.unit}</div>
                                                            <div className="text-[8px] text-slate-400 font-mono">原価: ¥{(item.costPrice || 0).toLocaleString()}</div>
                                                        </div>
                                                        <button
                                                            onClick={() => {
                                                                handleAddItem({ ...item });
                                                                alert(`${item.name} を追加しました`);
                                                            }}
                                                            className="bg-emerald-600 text-white p-2 rounded-xl shadow-md hover:bg-emerald-700 transition-all active:scale-95"
                                                        >
                                                            <Plus size={16} />
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                        <div className="p-4 border-t bg-slate-50 text-right">
                            <button onClick={() => setShowReslipImport(false)} className="px-8 py-3 bg-slate-900 text-white rounded-2xl text-xs font-black shadow-lg">閉じる</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
