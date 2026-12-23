
import {
    collection,
    onSnapshot,
    addDoc,
    setDoc,
    updateDoc,
    deleteDoc,
    doc,
    getDoc,
    query,
    where,
    getDocs,
    writeBatch,
    runTransaction,
    increment,
    getCountFromServer,
    Unsubscribe,
    deleteField
} from 'firebase/firestore';
import { signInWithPopup, signOut, onAuthStateChanged, User } from 'firebase/auth';
import { db, auth, googleProvider } from '../firebaseConfig';
import { Material, Customer, PricingRule, Slip, Estimate, PurchaseOrder, AppSettings } from '../types';
import { normalizeForSearch } from './searchUtils';

const COLLECTIONS = {
    MATERIALS: 'materials',
    CUSTOMERS: 'customers',
    RULES: 'pricingRules',
    SLIPS: 'slips',
    ESTIMATES: 'estimates',
    PURCHASE_ORDERS: 'purchaseOrders',
    SETTINGS: 'settings'
};

export const subscribeToAuth = (callback: (user: User | null) => void) => {
    return onAuthStateChanged(auth, callback);
};

export const loginWithGoogle = () => signInWithPopup(auth, googleProvider);
export const logout = () => signOut(auth);

const subscribe = <T extends { id: string }>(collectionName: string, callback: (data: T[]) => void): Unsubscribe => {
    // NOTE: orderBy('updatedAt') は updatedAt フィールドが存在しないドキュメントを
    // クエリから除外してしまうため、フィルタなしで全件取得しクライアント側でソートする。
    const q = collection(db, collectionName);
    return onSnapshot(q, (snapshot) => {
        const data = snapshot.docs.map(doc => {
            const { id: _, ...docData } = doc.data() as any;
            // Ensure doc.id is used as the primary identifier
            return { ...docData, id: doc.id } as T;
        });
        // updatedAt の降順ソートをクライアント側で実施
        data.sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
        callback(data);
    }, (err) => console.error(`Sync Error [${collectionName}]:`, err));
};

export const subscribeToMaterials = (cb: (m: Material[]) => void): Unsubscribe => subscribe<Material>(COLLECTIONS.MATERIALS, cb);
export const subscribeToCustomers = (cb: (c: Customer[]) => void): Unsubscribe => subscribe<Customer>(COLLECTIONS.CUSTOMERS, cb);
export const subscribeToPricingRules = (cb: (r: PricingRule[]) => void): Unsubscribe => subscribe<PricingRule>(COLLECTIONS.RULES, cb);
export const subscribeToSlips = (cb: (s: Slip[]) => void): Unsubscribe =>
    subscribe<Slip>(COLLECTIONS.SLIPS, (all) => cb(all.filter(s => s.type !== 'invoice_snapshot')));
export const subscribeToEstimates = (cb: (e: Estimate[]) => void): Unsubscribe => subscribe<Estimate>(COLLECTIONS.ESTIMATES, cb);
export const subscribeToPurchaseOrders = (cb: (po: PurchaseOrder[]) => void): Unsubscribe => subscribe<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS, cb);
export const subscribeToSettings = (cb: (s: AppSettings | null) => void): Unsubscribe => {
    const q = query(collection(db, COLLECTIONS.SETTINGS));
    return onSnapshot(q, (snapshot) => {
        if (snapshot.empty) {
            cb(null);
        } else {
            // 複数ドキュメントが存在しても最新の updatedAt を持つ1件を採用（No.103）
            const sortedDocs = [...snapshot.docs].sort((a, b) => {
                const ua = Number(a.data()?.updatedAt || 0);
                const ub = Number(b.data()?.updatedAt || 0);
                return ub - ua;
            });
            const primary = sortedDocs[0];
            cb({ id: primary.id, ...primary.data() } as any);
        }
    });
};

export const addMaterial = async (m: Omit<Material, 'id' | 'updatedAt'>) => {
    const { ...data } = m;
    const normCat = normalizeForSearch(data.category || '');
    const normName = normalizeForSearch(data.name || '');
    const normModel = normalizeForSearch(data.model || '');
    const normDims = normalizeForSearch(data.dimensions || '');
    const normMfg = normalizeForSearch(data.manufacturer || '');
    const normSize = normalizeForSearch((data as any).size || '');

    // 重複チェック: 表記ゆれ（×↔x、全角半角、スペース有無）を吸収した上で分類・品名・型式・寸法・メーカー・規格が全て一致するものを探す
    // ※田中さん決定(2026-12-01): メーカーが異なる品は定価・仕入・売価も異なるため別資材として扱う
    const q = query(
        collection(db, COLLECTIONS.MATERIALS),
        where('category', '==', data.category)
    );
    const snap = await getDocs(q);
    const isDuplicate = snap.docs.some(d => {
        const ex = d.data() as Material;
        return (
            normalizeForSearch(ex.category || '') === normCat &&
            normalizeForSearch(ex.name || '') === normName &&
            normalizeForSearch(ex.model || '') === normModel &&
            normalizeForSearch(ex.dimensions || '') === normDims &&
            normalizeForSearch(ex.manufacturer || '') === normMfg &&
            normalizeForSearch((ex as any).size || '') === normSize
        );
    });
    if (isDuplicate) {
        throw new Error('DUPLICATE_MATERIAL');
    }

    const docRef = await addDoc(collection(db, COLLECTIONS.MATERIALS), { ...data, updatedAt: Date.now() });
    return docRef.id;
};

export const updateMaterial = async (id: string, m: Partial<Material>) => {
    const { id: _, ...data } = m as any;
    
    // undefined を deleteField() に変換
    const cleanData: any = {};
    for (const [key, value] of Object.entries(data)) {
        if (value === undefined) {
            cleanData[key] = deleteField();
        } else {
            cleanData[key] = value;
        }
    }

    const docRef = doc(db, COLLECTIONS.MATERIALS, id);
    await updateDoc(docRef, { ...cleanData, updatedAt: Date.now() });
};

export const deleteMaterial = async (id: string) => {
    await deleteDoc(doc(db, COLLECTIONS.MATERIALS, id));
};

export const bulkDeleteMaterials = async (ids: string[]) => {
    const batch = writeBatch(db);
    ids.forEach(id => {
        const ref = doc(db, COLLECTIONS.MATERIALS, id);
        batch.delete(ref);
    });
    await batch.commit();
};

export const bulkUpdateMaterialsPrice = async (
    items: Material[],
    ids: string[],
    method: 'list_percent' | 'cost_markup' | 'list_to_cost',
    percent: number
) => {
    const batch = writeBatch(db);
    const selectedItems = items.filter(i => ids.includes(i.id));

    selectedItems.forEach(item => {
        let updateData: any = { updatedAt: Date.now() };

        if (method === 'list_percent' && item.listPrice > 0) {
            updateData.sellingPrice = Math.round(item.listPrice * (percent / 100));
        } else if (method === 'cost_markup' && item.costPrice > 0) {
            updateData.sellingPrice = Math.round(item.costPrice * (1 + (percent / 100)));
        } else if (method === 'list_to_cost' && item.listPrice > 0) {
            updateData.costPrice = Math.round(item.listPrice * (percent / 100));
        }

        if (Object.keys(updateData).length > 1) {
            const ref = doc(db, COLLECTIONS.MATERIALS, item.id);
            batch.update(ref, updateData);
        }
    });
    await batch.commit();
};

export const bulkSetCategory = async (ids: string[], newCategory: string) => {
    const batch = writeBatch(db);
    ids.forEach(id => {
        const ref = doc(db, COLLECTIONS.MATERIALS, id);
        batch.update(ref, { category: newCategory, updatedAt: Date.now() });
    });
    await batch.commit();
};

/**
 * 資材マスター内のメーカー名を一括で置換・統合する（表記ゆれ整理・取り扱いメーカー統一用）
 * fromNames に一致するメーカー名を持つ資材をすべて toName へ更新し、更新件数を返す。
 */
export const renameManufacturerInMaterials = async (fromNames: string[], toName: string): Promise<number> => {
    const targetName = toName.trim();
    const sourceSet = new Set(fromNames.map(n => n.trim()).filter(n => n !== '' && n !== targetName));
    if (!targetName || sourceSet.size === 0) return 0;

    const snap = await getDocs(collection(db, COLLECTIONS.MATERIALS));
    const targetDocIds: string[] = [];
    snap.docs.forEach(d => {
        const currentMfg = String((d.data() as any).manufacturer || '').trim();
        if (sourceSet.has(currentMfg)) {
            targetDocIds.push(d.id);
        }
    });

    if (targetDocIds.length === 0) return 0;

    const now = Date.now();
    const CHUNK = 450;
    for (let i = 0; i < targetDocIds.length; i += CHUNK) {
        const chunk = targetDocIds.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        chunk.forEach(id => {
            batch.update(doc(db, COLLECTIONS.MATERIALS, id), {
                manufacturer: targetName,
                updatedAt: now
            });
        });
        await batch.commit();
    }

    return targetDocIds.length;
};

export const importMaterials = async (items: Partial<Material>[]): Promise<{ addedCount: number; updatedCount: number }> => {
    // 既存資材を取得し、ID一致または正規化4項目一致（addMaterialと同一基準＋分類列省略時の3項目フォールバック）で重複追加を防ぎ上書き更新（upsert）する
    const existingSnap = await getDocs(collection(db, COLLECTIONS.MATERIALS));
    const existingById = new Map<string, Material>();
    const existingByKey = new Map<string, Material>();
    const existingByNoCatKey = new Map<string, Material>();

    // 田中さん決定(2026-12-01): メーカー・規格が異なる品は別資材として扱うため、全資材で品名・型式・寸法・メーカー・規格（＋分類）を突合キーに統一する
    const makeKey = (m: Partial<Material>, includeCategory = true) => {
        const name = normalizeForSearch(m.name || '');
        if (!name) return null;
        const model = normalizeForSearch(m.model || '');
        const dims = normalizeForSearch(m.dimensions || '');
        const mfg = normalizeForSearch(m.manufacturer || '');
        const size = normalizeForSearch((m as any).size || '');
        if (!includeCategory) {
            return [name, model, dims, mfg, size].join('||');
        }
        const cat = normalizeForSearch(m.category || '消耗品・雑材');
        return [name, model, dims, cat, mfg, size].join('||');
    };

    const isBetterKeeper = (candidate: Material, current: Material) => {
        const candHasStock = (candidate.quantity || 0) > 0 ? 1 : 0;
        const currHasStock = (current.quantity || 0) > 0 ? 1 : 0;
        if (candHasStock !== currHasStock) return candHasStock > currHasStock;
        if ((candidate.quantity || 0) !== (current.quantity || 0)) return (candidate.quantity || 0) > (current.quantity || 0);
        return (candidate.updatedAt || 0) > (current.updatedAt || 0);
    };

    // 取込開始前のオリジナル状態を保持（同一IDが複数行あるバッチで元の品目のキー判定に使う）
    const initialById = new Map<string, Material>();
    existingSnap.docs.forEach(d => {
        const mat = { ...(d.data() as any), id: d.id } as Material;
        existingById.set(mat.id, mat);
        initialById.set(mat.id, mat);
        const k = makeKey(mat, true);
        if (k) {
            const prev = existingByKey.get(k);
            if (!prev || isBetterKeeper(mat, prev)) {
                existingByKey.set(k, mat);
            }
        }
        const kNoCat = makeKey(mat, false);
        if (kNoCat) {
            const prevNoCat = existingByNoCatKey.get(kNoCat);
            if (!prevNoCat || isBetterKeeper(mat, prevNoCat)) {
                existingByNoCatKey.set(kNoCat, mat);
            }
        }
    });

    // バッチ内で同一の資材IDが何回出現するかを事前カウント（Excel行コピーによるID重複の安全な見分けに使う）
    const rawIdCounts = new Map<string, number>();
    items.forEach(item => {
        const rid = typeof item.id === 'string' ? item.id.trim() : '';
        if (rid) rawIdCounts.set(rid, (rawIdCounts.get(rid) || 0) + 1);
    });

    const operationsById = new Map<string, { ref: any; data: any; merge: boolean; isUpdate: boolean }>();
    const now = Date.now();

    items.forEach(item => {
        const name = (item.name || '').trim();
        if (!name) return;

        const hasIncomingCategory = typeof item.category === 'string' && item.category.trim() !== '';
        const hasIncomingUnit = typeof item.unit === 'string' && item.unit.trim() !== '';
        const normalizedItem: Partial<Material> = {
            ...item,
            name,
        };
        if (typeof item.model === 'string') normalizedItem.model = item.model.trim();
        if (typeof item.dimensions === 'string') normalizedItem.dimensions = item.dimensions.trim();
        if (hasIncomingCategory) {
            normalizedItem.category = item.category!.trim();
        } else {
            // JSON/AI等から category: "" が渡された場合も既存資材の分類を空で潰さず、新規作成時は既定値「消耗品・雑材」を使う
            delete normalizedItem.category;
        }
        if (typeof item.manufacturer === 'string') normalizedItem.manufacturer = item.manufacturer.trim();
        if (hasIncomingUnit) {
            normalizedItem.unit = item.unit!.trim();
        } else {
            delete normalizedItem.unit;
        }
        if (typeof item.location === 'string') normalizedItem.location = item.location.trim();
        if (typeof item.notes === 'string') normalizedItem.notes = item.notes.trim();

        const rawId = typeof normalizedItem.id === 'string' ? normalizedItem.id.trim() : '';
        const kFull = makeKey(normalizedItem, true);
        const kNoCat = makeKey(normalizedItem, false);

        const byKey = hasIncomingCategory
            ? (kFull ? existingByKey.get(kFull) : undefined)
            : (kNoCat ? existingByNoCatKey.get(kNoCat) : undefined);

        let byId = rawId ? existingById.get(rawId) : undefined;
        if (byId && rawId) {
            const countInBatch = rawIdCounts.get(rawId) || 1;
            if (countInBatch > 1) {
                // 同一資材IDが表内に2回以上出現（Excel行コピー等）：
                // 取込前の元資材と同じキーを持つ行だけを元IDに当て、寸法等を書き換えたコピー行は別資材（新規またはキー一致先）へ回す
                // これにより、コピー行が元の行より上に置かれても元の資材IDが書き換わらず、在庫二重計上も防げる
                const origMat = initialById.get(rawId) || byId;
                const origKey = makeKey(origMat, hasIncomingCategory);
                const currKey = hasIncomingCategory ? kFull : kNoCat;
                if (origKey !== currKey) {
                    byId = undefined;
                }
            }
            // ※ countInBatch === 1（表に1回だけ出る実在資材ID）は必ず自身の資材IDへ書き込む
            //   （名前キーで別の資材IDへ吸い込まれて往復時に値が入れ替わる・列の少ない表で別資材に当たる不具合を根絶）
        }

        const matched = byId || byKey;

        const { id: _, ...rawData } = normalizedItem as any;
        const cleanData = removeUndefined(rawData);

        if (matched) {
            const oldKeyFull = makeKey(matched, true);
            const oldKeyNoCat = makeKey(matched, false);

            // 既存資材（または同一バッチ内の先行行）に実在庫(>0)があり、取込側の数量が未指定または0の場合は実在庫を保護する
            const existingQty = matched.quantity || 0;
            const incomingQty = cleanData.quantity;
            const preservedQty = (existingQty > 0 && (incomingQty === undefined || incomingQty === 0))
                ? existingQty
                : (incomingQty ?? existingQty);

            const ref = doc(db, COLLECTIONS.MATERIALS, matched.id);
            const mergedData = { ...cleanData, quantity: preservedQty, updatedAt: now };
            const prevOp = operationsById.get(matched.id);
            operationsById.set(matched.id, {
                ref,
                data: prevOp ? { ...prevOp.data, ...mergedData } : mergedData,
                merge: true,
                isUpdate: prevOp ? prevOp.isUpdate : true
            });

            const updatedMat = { ...matched, ...mergedData, id: matched.id } as Material;
            existingById.set(matched.id, updatedMat);
            if (oldKeyFull && existingByKey.get(oldKeyFull)?.id === matched.id) existingByKey.delete(oldKeyFull);
            if (oldKeyNoCat && existingByNoCatKey.get(oldKeyNoCat)?.id === matched.id) existingByNoCatKey.delete(oldKeyNoCat);
            const newKeyFull = makeKey(updatedMat, true);
            const newKeyNoCat = makeKey(updatedMat, false);
            if (newKeyFull) existingByKey.set(newKeyFull, updatedMat);
            if (newKeyNoCat) existingByNoCatKey.set(newKeyNoCat, updatedMat);
        } else {
            const ref = doc(collection(db, COLLECTIONS.MATERIALS));
            const newData = {
                model: '',
                dimensions: '',
                category: '消耗品・雑材',
                unit: '個',
                listPrice: 0,
                sellingPrice: 0,
                costPrice: 0,
                quantity: 0,
                ...cleanData,
                updatedAt: now
            };
            operationsById.set(ref.id, {
                ref,
                data: newData,
                merge: false,
                isUpdate: false
            });

            const newMat = { ...newData, id: ref.id } as Material;
            existingById.set(ref.id, newMat);
            const newKeyFull = makeKey(newMat, true);
            const newKeyNoCat = makeKey(newMat, false);
            if (newKeyFull) existingByKey.set(newKeyFull, newMat);
            if (newKeyNoCat) existingByNoCatKey.set(newKeyNoCat, newMat);
        }
    });

    const operations = Array.from(operationsById.values());

    // Firestoreのバッチ書き込みは500件が上限のため、チャンクに分割して処理する
    const CHUNK_SIZE = 499;
    for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const chunk = operations.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach(op => {
            if (op.merge) {
                batch.set(op.ref, op.data, { merge: true });
            } else {
                batch.set(op.ref, op.data);
            }
        });
        await batch.commit();
    }

    const addedCount = operations.filter(op => !op.isUpdate).length;
    const updatedCount = operations.filter(op => op.isUpdate).length;
    return { addedCount, updatedCount };
};

export const addCustomer = async (c: Omit<Customer, 'id'>) => {
    const docRef = await addDoc(collection(db, COLLECTIONS.CUSTOMERS), { ...c, updatedAt: Date.now() });
    return docRef.id;
};
export const updateCustomer = async (id: string, c: Partial<Customer>) => {
    const docRef = doc(db, COLLECTIONS.CUSTOMERS, id);
    await updateDoc(docRef, { ...c, updatedAt: Date.now() });
};
export const deleteCustomer = (id: string) => deleteDoc(doc(db, COLLECTIONS.CUSTOMERS, id));

/**
 * No.46: 顧客と、その顧客に紐づく単価ルールを一括削除して孤児ルールの残存・別顧客への誤適用を防止する。
 */
export const deleteCustomerWithRules = async (customerId: string, ruleIds: string[]): Promise<number> => {
    const uniqueRuleIds = Array.from(new Set(ruleIds.filter(Boolean)));
    if (uniqueRuleIds.length <= 440) {
        const batch = writeBatch(db);
        uniqueRuleIds.forEach(rId => batch.delete(doc(db, COLLECTIONS.RULES, rId)));
        batch.delete(doc(db, COLLECTIONS.CUSTOMERS, customerId));
        await batch.commit();
        return uniqueRuleIds.length;
    }
    await bulkDeletePricingRules(uniqueRuleIds);
    await deleteDoc(doc(db, COLLECTIONS.CUSTOMERS, customerId));
    return uniqueRuleIds.length;
};

export const addPricingRule = async (r: Omit<PricingRule, 'id'>) => {
    if (!Number.isFinite(r.value) || (r.method === 'fixed_price' && r.value <= 0) || (r.method === 'percent_of_list' && r.value <= 0) || (r.method === 'markup_on_cost' && r.value <= -100)) {
        throw new Error('INVALID_PRICING_RULE_VALUE');
    }
    // 同一顧客・同一現場・同一資材(または同一分類・型式・寸法)の既存ルールを検索し、重複追加ではなく上書き更新(upsert)する
    const q = query(collection(db, COLLECTIONS.RULES), where('customerName', '==', r.customerName));
    const snap = await getDocs(q);
    const targetSite = (r.siteName || '').trim();
    const targetMatId = (r.materialId || '').trim();
    const targetName = (r.materialName || '').trim();
    const targetCat = (r.category || '').trim();
    const targetModel = (r.model || '').trim();
    const targetDims = (r.dimensions || '').trim();

    const matchedDocs = snap.docs.filter(d => {
        const data = d.data() as PricingRule;
        if ((data.siteName || '').trim() !== targetSite) return false;
        if (targetMatId) {
            if (data.materialId === targetMatId) return true;
            // 別の資材IDが設定されているルールは別資材（同一4項目で規格・メーカー違い等）の可能性があるため絶対に上書きしない
            if (data.materialId) return false;
            return (
                targetName !== '' &&
                (data.materialName || '').trim() === targetName &&
                (data.category || '').trim() === targetCat &&
                (data.model || '').trim() === targetModel &&
                (data.dimensions || '').trim() === targetDims
            );
        }
        return (
            !data.materialId &&
            (data.materialName || '').trim() === targetName &&
            (data.category || '').trim() === targetCat &&
            (data.model || '').trim() === targetModel &&
            (data.dimensions || '').trim() === targetDims
        );
    });

    const cleanRule = removeUndefined({ ...r, updatedAt: Date.now() });

    if (matchedDocs.length > 0) {
        const primaryDoc = matchedDocs[0];
        await updateDoc(doc(db, COLLECTIONS.RULES, primaryDoc.id), cleanRule);
        // 既に重複していた余剰ルールがあれば同時に削除して1本に収束させる
        if (matchedDocs.length > 1) {
            await Promise.all(matchedDocs.slice(1).map(dup => deleteDoc(doc(db, COLLECTIONS.RULES, dup.id))));
        }
        return primaryDoc.id;
    }

    const docRef = await addDoc(collection(db, COLLECTIONS.RULES), cleanRule);
    return docRef.id;
};
export const updatePricingRule = async (id: string, r: Partial<PricingRule>, options?: { preserveTimestamp?: boolean }) => {
    const docRef = doc(db, COLLECTIONS.RULES, id);
    const payload = options?.preserveTimestamp ? { ...r } : { ...r, updatedAt: Date.now() };
    await updateDoc(docRef, payload);
};
export const deletePricingRule = (id: string) => deleteDoc(doc(db, COLLECTIONS.RULES, id));

export const bulkDeletePricingRules = async (ids: string[]): Promise<number> => {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;
    const CHUNK = 450;
    for (let i = 0; i < uniqueIds.length; i += CHUNK) {
        const chunk = uniqueIds.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        chunk.forEach(id => {
            batch.delete(doc(db, COLLECTIONS.RULES, id));
        });
        await batch.commit();
    }
    return uniqueIds.length;
};

export const addSlip = async (s: Omit<Slip, 'id'>) => {
    const data = sanitizeData(s);
    const docRef = await addDoc(collection(db, COLLECTIONS.SLIPS), { ...data, updatedAt: Date.now() });
    return docRef.id;
};
export const setSlipWithId = async (id: string, s: Partial<Slip>) => {
    const sanitizedData = sanitizeData(s);
    const docRef = doc(db, COLLECTIONS.SLIPS, id);
    await setDoc(docRef, { ...sanitizedData, updatedAt: Date.now() }, { merge: true });
    return id;
};
export const updateSlip = async (id: string, data: Partial<Slip>) => {
    const sanitizedData = removeUndefined(data);
    const docRef = doc(db, COLLECTIONS.SLIPS, id);
    await updateDoc(docRef, { ...sanitizedData, updatedAt: Date.now() });
};
export const deleteSlip = (id: string) => deleteDoc(doc(db, COLLECTIONS.SLIPS, id));

/**
 * 請求書表紙に保存済み控え（新形式の分割チャンク、または旧形式の表紙内 snapshotPages）が存在するか判定する（No.123）
 */
export const hasInvoiceSnapshot = (cover?: Slip | null): boolean => {
    if (!cover) return false;
    const hasChunks = Array.isArray(cover.snapshotChunkIds) && cover.snapshotChunkIds.length > 0;
    const hasLegacyPages = Array.isArray(cover.snapshotPages) && cover.snapshotPages.length > 0;
    return hasChunks || hasLegacyPages;
};

const utf8ByteLength = (str: string): number => {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
};

/**
 * 請求書控えページ配列を Firestore 1MiB 上限に余裕を持って収まるチャンク配列へ分割する（No.123）
 * - 1チャンクあたり UTF-8 JSON で上限 200KB・最大 25 ページに抑え、Firestore 上でも ~250KB 以下（上限の約1/4）に保つ
 */
export const splitSnapshotPagesIntoChunks = (
    pages: Slip[],
    maxChunkBytes = 200 * 1024,
    maxPagesPerChunk = 25
): Slip[][] => {
    const chunks: Slip[][] = [];
    let currentChunk: Slip[] = [];
    let currentBytes = 0;

    for (const rawPage of pages) {
        const { snapshotPages: _nested, ...pageWithoutNested } = (rawPage || {}) as any;
        const cleanPage = JSON.parse(JSON.stringify(pageWithoutNested)) as Slip;
        const pageBytes = utf8ByteLength(JSON.stringify(cleanPage));

        if (
            currentChunk.length > 0 &&
            (currentBytes + pageBytes > maxChunkBytes || currentChunk.length >= maxPagesPerChunk)
        ) {
            chunks.push(currentChunk);
            currentChunk = [];
            currentBytes = 0;
        }
        currentChunk.push(cleanPage);
        currentBytes += pageBytes;
    }

    if (currentChunk.length > 0) {
        chunks.push(currentChunk);
    }
    return chunks;
};

const ORPHAN_SNAPSHOT_CLEANUP_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 後片付けで削除してよい旧チャンクIDを選定する純粋関数（No.123 / QA id=253）
 * - 最新表紙がすでに自分の世代（expectedChunkIds）を指していない場合は、別端末/再実行の同時書込みに上書きされたため何も消さない
 * - 削除対象は「今回の表紙切替で直前に置換した旧世代チャンク(replacedChunkIds)」と「1日以上前に作成された未参照の孤立チャンク」のみに限定し、
 *   同時実行中の他端末が書き込んでいる新しい世代のチャンクを誤削除しない
 */
export const selectStaleSnapshotChunkIds = (params: {
    latestCoverChunkIds: string[];
    expectedChunkIds: string[];
    replacedChunkIds: string[];
    existingChunks: Array<{ id: string; snapshotSavedAt?: number; updatedAt?: number; createdAt?: number }>;
    now: number;
    orphanMinAgeMs?: number;
}): string[] => {
    const {
        latestCoverChunkIds,
        expectedChunkIds,
        replacedChunkIds,
        existingChunks,
        now,
        orphanMinAgeMs = ORPHAN_SNAPSHOT_CLEANUP_MIN_AGE_MS
    } = params;

    // 最新の表紙が自分の世代を指していなければ何も消さない
    if (
        latestCoverChunkIds.length !== expectedChunkIds.length ||
        !expectedChunkIds.every((id, idx) => latestCoverChunkIds[idx] === id)
    ) {
        return [];
    }

    const liveIdSet = new Set(latestCoverChunkIds);
    const staleIdSet = new Set<string>();

    // 1. 表紙切替トランザクション直前に表紙が指していた旧世代チャンクを確実に削除
    replacedChunkIds.forEach(oldId => {
        if (oldId && !liveIdSet.has(oldId)) staleIdSet.add(oldId);
    });

    // 2. 途中中断などで孤立したチャンクは、保存から1日以上経過した物だけを削除（同時実行中の新しい世代を保護）
    existingChunks.forEach(ch => {
        if (!ch.id || liveIdSet.has(ch.id)) return;
        const ts = typeof ch.snapshotSavedAt === 'number'
            ? ch.snapshotSavedAt
            : (typeof ch.updatedAt === 'number' ? ch.updatedAt : (typeof ch.createdAt === 'number' ? ch.createdAt : 0));
        if (now - ts >= orphanMinAgeMs) {
            staleIdSet.add(ch.id);
        }
    });

    return Array.from(staleIdSet);
};

/**
 * 一括請求書／現場別請求書の表紙と控えページを分割保存する（No.123）
 * 1. 保存のたびに世代ID付きの新規チャンクID（${coverId}__snap_${generationId}_${idx}）へ先に保存（既存表紙が指す旧チャンクを上書きしない）
 * 2. 全チャンク保存完了後、トランザクションで表紙の直前チャンク一覧を取得しつつ軽量な表紙文書（snapshotPages は deleteField() で除去）へ切替
 * 3. 表紙を読み直し、まだ自分の世代を指している時だけ「直前に置換した旧チャンク」と「1日以上前の孤立チャンク」を安全に削除（同時実行の相互削除を防止・QA id=253）
 */
export const saveInvoiceCoverWithSnapshot = async (params: {
    coverId: string;
    coverData: Partial<Slip>;
    snapshotPages: Slip[];
    snapshotSavedAt: number;
    previousChunkIds?: string[];
}): Promise<{
    coverId: string;
    snapshotChunkIds: string[];
    snapshotPageCount: number;
    snapshotSavedAt: number;
}> => {
    const { coverId, coverData, snapshotPages, snapshotSavedAt, previousChunkIds = [] } = params;
    const now = Date.now();
    const chunks = splitSnapshotPagesIntoChunks(snapshotPages);
    // 世代トークンをチャンクIDに含め、再作成の途中で中断されても既存表紙のチャンクを上書き・混在させない（QA id=239）
    const generationToken = `${snapshotSavedAt}_${Math.random().toString(36).slice(2, 8)}`;
    const chunkIds = chunks.map((_, idx) => `${coverId}__snap_${generationToken}_${String(idx).padStart(4, '0')}`);

    // 1. チャンク文書を先にバッチ保存（1バッチ最大8チャンク≒2MB以下で Firestore の10MiB制限を余裕で回避）
    const MAX_CHUNKS_PER_BATCH = 8;
    for (let i = 0; i < chunks.length; i += MAX_CHUNKS_PER_BATCH) {
        const batch = writeBatch(db);
        const sliceEnd = Math.min(i + MAX_CHUNKS_PER_BATCH, chunks.length);
        for (let idx = i; idx < sliceEnd; idx++) {
            const chunkId = chunkIds[idx];
            const chunkPayload = sanitizeData({
                type: 'invoice_snapshot',
                snapshotCoverId: coverId,
                snapshotChunkIndex: idx,
                snapshotChunkTotal: chunks.length,
                snapshotSavedAt,
                snapshotPages: chunks[idx],
                customerName: coverData.customerName || '',
                ...(coverData.customerId ? { customerId: coverData.customerId } : {}),
                constructionName: coverData.constructionName || '',
                slipNumber: coverData.slipNumber || '',
                date: coverData.date || '',
                items: [],
                totalAmount: 0,
                taxAmount: 0,
                grandTotal: 0,
                deliveryTime: 'none',
                deliveryDestination: 'none',
                isClosed: true,
                createdAt: snapshotSavedAt
            });
            batch.set(doc(db, COLLECTIONS.SLIPS, chunkId), { ...chunkPayload, updatedAt: now });
        }
        await batch.commit();
    }

    // 2. 全チャンク保存成功後、トランザクションで直前の表紙が指していた旧チャンクIDを正確に捕捉しつつ表紙を更新
    const { snapshotPages: _dropLegacy, id: _dropId, ...coverWithoutSnapshots } = coverData as any;
    const sanitizedCover = sanitizeData(coverWithoutSnapshots);
    const coverRef = doc(db, COLLECTIONS.SLIPS, coverId);
    let replacedChunkIds: string[] = [...previousChunkIds];
    await runTransaction(db, async (tx) => {
        const prevSnap = await tx.get(coverRef);
        if (prevSnap.exists()) {
            const prevData = prevSnap.data() as Slip;
            if (Array.isArray(prevData.snapshotChunkIds)) {
                replacedChunkIds = prevData.snapshotChunkIds;
            }
        }
        tx.set(
            coverRef,
            {
                ...sanitizedCover,
                snapshotVersion: 2,
                snapshotChunkIds: chunkIds,
                snapshotPageCount: snapshotPages.length,
                snapshotSavedAt,
                snapshotPages: deleteField(),
                updatedAt: now
            },
            { merge: true }
        );
    });

    // 3. 安全な後片付け（最新表紙を再読込し、自分の世代のままの時だけ直前置換分＋1日以上前の孤立チャンクを削除・QA id=253）
    try {
        const latestCoverSnap = await getDoc(coverRef);
        const latestCoverData = latestCoverSnap.exists() ? (latestCoverSnap.data() as Slip) : null;
        const latestCoverChunkIds = Array.isArray(latestCoverData?.snapshotChunkIds) ? latestCoverData!.snapshotChunkIds : [];

        const existingChunksSnap = await getDocs(
            query(collection(db, COLLECTIONS.SLIPS), where('snapshotCoverId', '==', coverId))
        );
        const staleIds = selectStaleSnapshotChunkIds({
            latestCoverChunkIds,
            expectedChunkIds: chunkIds,
            replacedChunkIds,
            existingChunks: existingChunksSnap.docs.map(d => {
                const data = d.data() as any;
                return {
                    id: d.id,
                    snapshotSavedAt: data.snapshotSavedAt,
                    updatedAt: data.updatedAt,
                    createdAt: data.createdAt
                };
            }),
            now: Date.now()
        });
        const DELETE_BATCH_SIZE = 400;
        for (let i = 0; i < staleIds.length; i += DELETE_BATCH_SIZE) {
            const batch = writeBatch(db);
            staleIds.slice(i, i + DELETE_BATCH_SIZE).forEach(staleId => {
                batch.delete(doc(db, COLLECTIONS.SLIPS, staleId));
            });
            await batch.commit();
        }
    } catch (cleanupErr) {
        console.warn('Stale snapshot chunk cleanup failed (non-fatal):', cleanupErr);
    }

    return {
        coverId,
        snapshotChunkIds: chunkIds,
        snapshotPageCount: snapshotPages.length,
        snapshotSavedAt
    };
};

/**
 * 読み込んだチャンク群と表紙の整合性（存在・snapshotSavedAt一致・連番/総数・総ページ数）を検証してページ配列を組み立てる（No.123 続き / QA id=239）
 * - 再作成途中中断などで新旧チャンクが混在・欠損している場合は例外を送出し、混ざった控えを開かせない
 */
export const validateAndAssembleSnapshotChunks = (
    cover: Pick<Slip, 'id' | 'snapshotSavedAt' | 'snapshotPageCount' | 'snapshotChunkIds'>,
    chunkEntries: Array<{ exists: boolean; data?: Partial<Slip> | null }>
): Slip[] => {
    const expectedTotal = chunkEntries.length;
    const expectedSavedAt = typeof cover.snapshotSavedAt === 'number' ? cover.snapshotSavedAt : undefined;
    let firstChunkSavedAt: number | undefined = undefined;
    const pages: Slip[] = [];

    for (let i = 0; i < expectedTotal; i++) {
        const entry = chunkEntries[i];
        if (!entry || !entry.exists || !entry.data) {
            throw new Error(
                `控えデータの一部（${i + 1}/${expectedTotal}）が見つかりません。請求書を「再作成」して保存し直してください。`
            );
        }
        const data = entry.data;
        if (cover.id && data.snapshotCoverId && data.snapshotCoverId !== cover.id) {
            throw new Error(
                `控えデータの紐づけが一致しません（${i + 1}/${expectedTotal}）。混ざった控えを防ぐため表示を止めました。請求書を「再作成」して保存し直してください。`
            );
        }
        if (typeof data.snapshotChunkIndex === 'number' && data.snapshotChunkIndex !== i) {
            throw new Error(
                `控えデータの順序が一致しません（${i + 1}/${expectedTotal}）。再作成の途中で中断された可能性があるため、請求書を「再作成」して保存し直してください。`
            );
        }
        if (typeof data.snapshotChunkTotal === 'number' && data.snapshotChunkTotal !== expectedTotal) {
            throw new Error(
                `控えデータの分割数が一致しません（期待: ${expectedTotal} / 読込: ${data.snapshotChunkTotal}）。再作成の途中で中断された可能性があるため、請求書を「再作成」して保存し直してください。`
            );
        }
        if (typeof data.snapshotSavedAt === 'number') {
            if (expectedSavedAt !== undefined && data.snapshotSavedAt !== expectedSavedAt) {
                throw new Error(
                    `控えデータと表紙の保存時刻が一致しません（新旧の控えが混在している可能性があります）。表示を止めましたので、請求書を「再作成」して保存し直してください。`
                );
            }
            if (firstChunkSavedAt === undefined) {
                firstChunkSavedAt = data.snapshotSavedAt;
            } else if (data.snapshotSavedAt !== firstChunkSavedAt) {
                throw new Error(
                    `控えデータ内に異なる時点のページが混在しています。表示を止めましたので、請求書を「再作成」して保存し直してください。`
                );
            }
        } else if (expectedSavedAt !== undefined) {
            throw new Error(
                `控えデータに保存時刻が記録されていません（${i + 1}/${expectedTotal}）。請求書を「再作成」して保存し直してください。`
            );
        }
        if (!Array.isArray(data.snapshotPages)) {
            throw new Error(
                `控えデータの形式が不正です（${i + 1}/${expectedTotal}）。請求書を「再作成」して保存し直してください。`
            );
        }
        pages.push(...data.snapshotPages);
    }

    if (typeof cover.snapshotPageCount === 'number' && pages.length !== cover.snapshotPageCount) {
        throw new Error(
            `控えのページ数が表紙の記録と一致しません（期待: ${cover.snapshotPageCount}ページ / 読込: ${pages.length}ページ）。請求書を「再作成」して保存し直してください。`
        );
    }

    return pages;
};

/**
 * 保存済みの請求書控えページをページ順に読み込む（No.123）
 * - 新形式（snapshotChunkIds）の分割チャンクを優先して読み込み、表紙との整合性を検証する
 * - 旧形式（表紙内 snapshotPages）も互換読み取りする
 */
export const loadInvoiceSnapshotPages = async (cover: Slip): Promise<Slip[]> => {
    if (Array.isArray(cover.snapshotChunkIds) && cover.snapshotChunkIds.length > 0) {
        const snaps = await Promise.all(
            cover.snapshotChunkIds.map(chunkId => getDoc(doc(db, COLLECTIONS.SLIPS, chunkId)))
        );
        return validateAndAssembleSnapshotChunks(
            cover,
            snaps.map(snap => ({
                exists: snap.exists(),
                data: snap.exists() ? (snap.data() as Slip) : null
            }))
        );
    }

    if (Array.isArray(cover.snapshotPages) && cover.snapshotPages.length > 0) {
        return cover.snapshotPages;
    }

    return [];
};

/**
 * 請求書表紙の金額項目（前回御請求額・御入金額・繰越・合計等）のみを更新する（No.123）
 * - snapshotPages を一切書き直さないため高速かつ 1MiB 上限超過を防ぐ
 */
export const updateInvoiceCoverFields = async (
    coverId: string,
    updates: Partial<Slip>,
    fallbackCover?: Partial<Slip>
) => {
    const { snapshotPages: _sp, id: _id, ...safeUpdates } = updates as any;
    const cleanUpdates = removeUndefined(safeUpdates);
    const docRef = doc(db, COLLECTIONS.SLIPS, coverId);
    try {
        await updateDoc(docRef, { ...cleanUpdates, updatedAt: Date.now() });
    } catch (err: any) {
        if (err?.code === 'not-found' && fallbackCover) {
            const { snapshotPages: _fsp, id: _fid, ...safeFallback } = fallbackCover as any;
            const sanitized = sanitizeData({ ...safeFallback, ...cleanUpdates });
            await setDoc(docRef, { ...sanitized, updatedAt: Date.now() }, { merge: true });
            return;
        }
        throw err;
    }
};

/**
 * 請求書表紙と紐づく分割控えチャンクをまとめて削除する（重複cover統合時の後片付け用）
 */
export const deleteInvoiceCoverWithSnapshots = async (coverId: string) => {
    const chunkSnap = await getDocs(
        query(collection(db, COLLECTIONS.SLIPS), where('snapshotCoverId', '==', coverId))
    );
    const idsToDelete = [coverId, ...chunkSnap.docs.map(d => d.id)];
    const BATCH_SIZE = 400;
    for (let i = 0; i < idsToDelete.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        idsToDelete.slice(i, i + BATCH_SIZE).forEach(id => {
            batch.delete(doc(db, COLLECTIONS.SLIPS, id));
        });
        await batch.commit();
    }
};

/**
 * 出庫実数確定を1つのトランザクションで原子的に実行する（No.77）
 * - 元の出庫伝票が削除済み(NOT_FOUND)または既に確定済み(isClosed===true)の場合は競合エラーを送出して二重発行を防ぐ
 * - 仮納品書の作成/更新・元出庫伝票のクローズ・欠品伝票の作成/更新を1回のトランザクションで一括コミットし、途中失敗やタブ閉鎖による不整合を防ぐ
 */
export const confirmDeliveryAtomic = async (params: {
    outboundId: string;
    provSlip: Omit<Slip, 'id'>;
    existingProvId?: string;
    reslip?: Omit<Slip, 'id'> | null;
    existingReslipId?: string;
}): Promise<{ provId: string; reslipId?: string }> => {
    const { outboundId, provSlip, existingProvId, reslip, existingReslipId } = params;
    const outboundRef = doc(db, COLLECTIONS.SLIPS, outboundId);
    const provDocId = existingProvId || `prov_${outboundId}`;
    const provRef = doc(db, COLLECTIONS.SLIPS, provDocId);
    const reslipDocId = reslip ? (existingReslipId || `reslip_${outboundId}`) : undefined;
    const reslipRef = reslipDocId ? doc(db, COLLECTIONS.SLIPS, reslipDocId) : undefined;

    await runTransaction(db, async (transaction) => {
        const outboundSnap = await transaction.get(outboundRef);
        if (!outboundSnap.exists()) {
            throw new Error('OUTBOUND_NOT_FOUND');
        }
        const outboundData = outboundSnap.data() as Slip;
        if (outboundData.isClosed) {
            throw new Error('ALREADY_CONFIRMED');
        }

        const now = Date.now();
        const cleanProv = sanitizeData(provSlip);
        transaction.set(provRef, { ...cleanProv, updatedAt: now });
        transaction.update(outboundRef, { isClosed: true, isHandled: true, updatedAt: now });

        if (reslip && reslipRef) {
            const cleanReslip = sanitizeData(reslip);
            transaction.set(reslipRef, { ...cleanReslip, updatedAt: now + 50 });
        }
    });

    return { provId: provDocId, reslipId: reslipDocId };
};

/**
 * 新規伝票の追加と（欠品再作成時の）元欠品伝票の削除を1つのバッチで原子的に実行する（No.77）
 */
export const addSlipAtomic = async (s: Omit<Slip, 'id'>, reslipIdToDelete?: string | null): Promise<string> => {
    const data = sanitizeData(s);
    const newDocRef = doc(collection(db, COLLECTIONS.SLIPS));
    const batch = writeBatch(db);
    batch.set(newDocRef, { ...data, updatedAt: Date.now() });
    if (reslipIdToDelete) {
        batch.delete(doc(db, COLLECTIONS.SLIPS, reslipIdToDelete));
    }
    await batch.commit();
    return newDocRef.id;
};

const removeUndefined = (obj: any): any => {
    if (Array.isArray(obj)) {
        return obj.map(item => removeUndefined(item));
    }
    if (typeof obj === 'object' && obj !== null) {
        const cleaned: any = {};
        Object.keys(obj).forEach(key => {
            const value = obj[key];
            if (value !== undefined) {
                cleaned[key] = removeUndefined(value);
            }
        });
        return cleaned;
    }
    return obj;
};

const sanitizeData = (obj: any, isRoot = true) => {
    const sanitized: any = {};
    Object.keys(obj).forEach(key => {
        if (key === 'id' && isRoot) return; // Only strip ID at the root level
        const value = obj[key];
        if (value === undefined) return;
        if (Array.isArray(value)) {
            sanitized[key] = value.map(item => (typeof item === 'object' && item !== null) ? sanitizeData(item, false) : item);
        } else if (typeof value === 'object' && value !== null) {
            sanitized[key] = sanitizeData(value, false);
        } else {
            sanitized[key] = value;
        }
    });
    return sanitized;
};

export const addEstimate = async (e: Omit<Estimate, 'id'>) => {
    const data = sanitizeData(e);
    const docRef = await addDoc(collection(db, COLLECTIONS.ESTIMATES), { ...data, updatedAt: Date.now() });
    return docRef.id;
};

export const updateEstimate = async (id: string, e: Partial<Estimate>) => {
    const { id: _, ...rest } = e as any;
    const data = removeUndefined(rest);
    const docRef = doc(db, COLLECTIONS.ESTIMATES, id);
    await updateDoc(docRef, { ...data, updatedAt: Date.now() });
};
export const deleteEstimate = (id: string) => deleteDoc(doc(db, COLLECTIONS.ESTIMATES, id));

export const addPurchaseOrder = async (po: Omit<PurchaseOrder, 'id'>) => {
    const data = sanitizeData(po);
    const docRef = await addDoc(collection(db, COLLECTIONS.PURCHASE_ORDERS), { ...data, updatedAt: Date.now() });
    return docRef.id;
};

export const updatePurchaseOrder = async (id: string, po: Partial<PurchaseOrder>) => {
    const { id: _, ...rest } = po as any;
    const data = removeUndefined(rest);
    const docRef = doc(db, COLLECTIONS.PURCHASE_ORDERS, id);
    await updateDoc(docRef, { ...data, updatedAt: Date.now() });
};

export const deletePurchaseOrder = (id: string) => deleteDoc(doc(db, COLLECTIONS.PURCHASE_ORDERS, id));

export class SettingsConflictError extends Error {
    public readonly latestSettings: AppSettings;
    constructor(latestSettings: AppSettings) {
        super('SETTINGS_CONFLICT');
        this.name = 'SettingsConflictError';
        this.latestSettings = latestSettings;
    }
}

export const updateSettings = async (
    id: string,
    s: Partial<AppSettings>,
    options?: { expectedUpdatedAt?: number; baseSnapshot?: Partial<AppSettings>; checkFields?: (keyof AppSettings)[] }
) => {
    const { id: _, updatedAt: _u, ...rest } = s as any;
    const data = removeUndefined(rest);

    // No.103: id が 'new' や未指定でも既存ドキュメントを探し、必ず1件のみを更新する（2件目を作らない）
    let targetId = id && id !== 'new' ? id : '';
    if (!targetId) {
        const snap = await getDocs(collection(db, COLLECTIONS.SETTINGS));
        if (!snap.empty) {
            const sortedDocs = [...snap.docs].sort((a, b) => {
                const ua = Number(a.data()?.updatedAt || 0);
                const ub = Number(b.data()?.updatedAt || 0);
                return ub - ua;
            });
            targetId = sortedDocs[0].id;
        } else {
            // 初回作成も固定ID 'default' にすることで同時初回保存による2件目作成を防止
            targetId = 'default';
        }
    }

    const docRef = doc(db, COLLECTIONS.SETTINGS, targetId);
    const now = Date.now();

    await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(docRef);
        if (!existingSnap.exists()) {
            tx.set(docRef, { ...data, updatedAt: now }, { merge: true });
            return;
        }
        const serverData = existingSnap.data() as AppSettings & { updatedAt?: number };
        if (
            options?.expectedUpdatedAt !== undefined &&
            serverData.updatedAt !== undefined &&
            serverData.updatedAt !== options.expectedUpdatedAt
        ) {
            // baseSnapshot と checkFields がある場合、対象フィールドが他者によって変更された時のみ競合扱いとする
            const checkFields = options.checkFields;
            const baseSnap = options.baseSnapshot;
            const hasRelevantConflict = !checkFields || !baseSnap || checkFields.some(field => {
                return JSON.stringify((serverData as any)[field] ?? null) !== JSON.stringify((baseSnap as any)[field] ?? null);
            });
            if (hasRelevantConflict) {
                throw new SettingsConflictError({ id: existingSnap.id, ...serverData } as AppSettings);
            }
        }
        // merge 相当の update により、送信していない categories / manufacturers 等は消えない
        tx.update(docRef, { ...data, updatedAt: now });
    });

    return targetId;
};

export const updateMaterialQuantity = async (id: string, delta: number) => {
    const docRef = doc(db, COLLECTIONS.MATERIALS, id);
    await updateDoc(docRef, {
        quantity: increment(delta),
        updatedAt: Date.now()
    });
};

export const receivePurchaseOrderItems = async (items: { id: string, quantity: number }[]) => {
    const batch = writeBatch(db);
    items.forEach(item => {
        const ref = doc(db, COLLECTIONS.MATERIALS, item.id);
        batch.update(ref, {
            quantity: increment(item.quantity),
            updatedAt: Date.now()
        });
    });
    await batch.commit();
};

export const markSlipAsHandled = async (id: string) => {
    const docRef = doc(db, COLLECTIONS.SLIPS, id);
    await updateDoc(docRef, { isHandled: true, updatedAt: Date.now() });
};

/** 診断用: Firestoreのmaterialsコレクションの実際のドキュメント数を返す */
export const countMaterialsInFirestore = async (): Promise<number> => {
    const snap = await getCountFromServer(collection(db, COLLECTIONS.MATERIALS));
    return snap.data().count;
};

/**
 * 重複資材を削除する。
 * name + model + dimensions + category が完全一致するものを重複とみなし、
 * updatedAt が最新のものだけ残して残りを削除する。
 *
 * 【安全ガード】
 * - model と dimensions がどちらも空の場合は「情報不足」とみなし重複判定から除外する
 *   （品名だけ同じ別規格が誤削除されるリスクを防ぐ）
 * - 削除対象が 50 件を超える場合は呼び出し元で確認を求めること
 * 削除件数を返す。
 */
export const deduplicateMaterials = async (items: Material[]): Promise<number> => {
    // 重複グループをまとめる
    const groups = new Map<string, Material[]>();
    for (const item of items) {
        const name  = (item.name  || '').trim();
        const model = (item.model || '').trim();
        const dims  = (item.dimensions || '').trim();
        const cat   = (item.category   || '').trim();
        const mfg   = (item.manufacturer || '').trim();
        const size  = ((item as any).size || '').trim();

        // 品名が空、または model・dimensions が両方空の場合は重複判定しない
        // （寸法で区別される規格品が誤削除されるのを防ぐ）
        // ※メーカー・規格が異なる品は別資材として扱い統合しない
        if (!name || (!model && !dims)) continue;

        const key = [name, model, dims, cat, mfg, size].join('||');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(item);
    }

    // 重複があるグループから「実在庫あり優先 → updatedAt最新優先」で残す1件を決め、削除対象ID→残存IDの対応を記録
    const idsToDelete: string[] = [];
    const deletedToKeeperMap = new Map<string, string>();
    const keeperIdsSet = new Set<string>();
    const keeperStockUpdates: { id: string; updates: Partial<Material> }[] = [];

    for (const group of groups.values()) {
        if (group.length <= 1) continue;
        // 1. 実在庫(quantity > 0)がある行を最優先で残す（在庫0の直近インポート行で実在庫行が消えるのを防ぐ）
        // 2. 同じ在庫有無なら在庫数が多い順 → updatedAt が新しい順
        group.sort((a, b) => {
            const hasStockA = (a.quantity || 0) > 0 ? 1 : 0;
            const hasStockB = (b.quantity || 0) > 0 ? 1 : 0;
            if (hasStockA !== hasStockB) return hasStockB - hasStockA;
            if ((b.quantity || 0) !== (a.quantity || 0)) return (b.quantity || 0) - (a.quantity || 0);
            return (b.updatedAt || 0) - (a.updatedAt || 0);
        });

        const keeper = group[0];
        const removed = group.slice(1);
        keeperIdsSet.add(keeper.id);

        // 複数行に実在庫(>0)がある場合は合算して実在庫が消えないようにする
        const positiveStockItems = group.filter(g => (g.quantity || 0) > 0);
        const totalPositiveStock = positiveStockItems.reduce((sum, g) => sum + (g.quantity || 0), 0);
        const targetQty = positiveStockItems.length > 1
            ? totalPositiveStock
            : Math.max(...group.map(g => g.quantity || 0));

        const keeperUpdates: Partial<Material> = {};
        if ((keeper.quantity || 0) !== targetQty) {
            keeperUpdates.quantity = targetQty;
        }
        if (Object.keys(keeperUpdates).length > 0) {
            keeperStockUpdates.push({ id: keeper.id, updates: keeperUpdates });
        }

        for (const r of removed) {
            idsToDelete.push(r.id);
            deletedToKeeperMap.set(r.id, keeper.id);
        }
    }

    if (idsToDelete.length === 0) return 0;

    // 削除される資材IDおよび残存資材IDを参照していた顧客別単価ルールを検査：
    // (1) updatedAt は元の値を維持する（Date.now()で上書きすると古いルールが新しいルールに逆転勝利するため）
    // (2) 残存側と削除側の両方に同一顧客・同一現場のルールがある場合は、updatedAt が新しい方を残して古い重複ルールを削除する
    const rulesSnap = await getDocs(collection(db, COLLECTIONS.RULES));
    const affectedRulesByKey = new Map<string, { docId: string; data: PricingRule; targetKeeperId: string }[]>();

    rulesSnap.docs.forEach(d => {
        const rData = d.data() as PricingRule;
        const matId = rData.materialId || '';
        if (!matId) return;
        const targetKeeperId = deletedToKeeperMap.get(matId) || (keeperIdsSet.has(matId) ? matId : '');
        if (!targetKeeperId) return;

        const custKey = normalizeForSearch(rData.customerName || '');
        const siteKey = normalizeForSearch(rData.siteName || '');
        const groupKey = `${targetKeeperId}||${custKey}||${siteKey}`;
        if (!affectedRulesByKey.has(groupKey)) affectedRulesByKey.set(groupKey, []);
        affectedRulesByKey.get(groupKey)!.push({ docId: d.id, data: rData, targetKeeperId });
    });

    const ruleRelinks: { ruleId: string; newMaterialId: string }[] = [];
    const ruleIdsToDelete: string[] = [];

    affectedRulesByKey.forEach(ruleList => {
        // updatedAt の新しい順にソート
        ruleList.sort((a, b) => ((b.data as any).updatedAt || 0) - ((a.data as any).updatedAt || 0));
        const winner = ruleList[0];
        if (winner.data.materialId !== winner.targetKeeperId) {
            ruleRelinks.push({
                ruleId: winner.docId,
                newMaterialId: winner.targetKeeperId
            });
        }
        // 同一顧客・現場・残存資材に重なる古い方のルールは削除して古い単価への逆転を防ぐ
        ruleList.slice(1).forEach(loser => {
            if (deletedToKeeperMap.has(loser.data.materialId || '') || loser.data.materialId === loser.targetKeeperId) {
                ruleIdsToDelete.push(loser.docId);
            }
        });
    });

    // 発注書(po_slips)の明細が削除対象の資材IDを参照している場合も残存IDへ付け替え、入荷完了処理時のNOT_FOUNDエラーを防ぐ
    const poSnap = await getDocs(collection(db, COLLECTIONS.PURCHASE_ORDERS));
    const poUpdates: { poId: string; items: any[] }[] = [];
    poSnap.docs.forEach(d => {
        const poData = d.data() as any;
        if (!Array.isArray(poData.items)) return;
        let changed = false;
        const nextItems = poData.items.map((it: any) => {
            const newId = it.id && deletedToKeeperMap.get(it.id);
            const newMatId = it.materialId && deletedToKeeperMap.get(it.materialId);
            if (newId || newMatId) {
                changed = true;
                return {
                    ...it,
                    ...(newId ? { id: newId } : {}),
                    ...(newMatId ? { materialId: newMatId } : {})
                };
            }
            return it;
        });
        if (changed) {
            poUpdates.push({ poId: d.id, items: nextItems });
        }
    });

    // バッチ操作を組み立てて500件未満ずつコミット
    const ops: ((batch: any) => void)[] = [];
    keeperStockUpdates.forEach(u => {
        ops.push(b => b.update(doc(db, COLLECTIONS.MATERIALS, u.id), { ...u.updates }));
    });
    ruleRelinks.forEach(rl => {
        // updatedAt は変更せず materialId のみ付け替える
        ops.push(b => b.update(doc(db, COLLECTIONS.RULES, rl.ruleId), { materialId: rl.newMaterialId }));
    });
    ruleIdsToDelete.forEach(rId => {
        ops.push(b => b.delete(doc(db, COLLECTIONS.RULES, rId)));
    });
    poUpdates.forEach(pu => {
        ops.push(b => b.update(doc(db, COLLECTIONS.PURCHASE_ORDERS, pu.poId), { items: pu.items }));
    });
    idsToDelete.forEach(id => {
        ops.push(b => b.delete(doc(db, COLLECTIONS.MATERIALS, id)));
    });

    const CHUNK = 450;
    for (let i = 0; i < ops.length; i += CHUNK) {
        const chunk = ops.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        chunk.forEach(fn => fn(batch));
        await batch.commit();
    }

    return idsToDelete.length;
};
