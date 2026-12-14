function serviceUnavailable(message, cause) {
    const error = new Error(message);
    error.status = 503;
    error.cause = cause;
    return error;
}

export function createQdrantClient({
    url = process.env.QDRANT_URL || "http://127.0.0.1:6333",
    collection = process.env.QDRANT_COLLECTION || "vyazma_baraholka"
} = {}) {
    const base = url.replace(/\/+$/, "");

    async function request(path, { method = "GET", body, allowNotFound = false, signal } = {}) {
        let response;
        try {
            response = await fetch(`${base}${path}`, {
                method,
                headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
                body: body !== undefined ? JSON.stringify(body) : undefined,
                signal: signal || AbortSignal.timeout(30_000)
            });
        } catch (error) {
            if (error?.name === "AbortError" && signal?.aborted) throw error;
            throw serviceUnavailable(`Векторное хранилище Qdrant недоступно (${error.message}).`, error);
        }

        if (allowNotFound && response.status === 404) return null;
        const text = await response.text();
        let data = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = text;
        }
        if (!response.ok) {
            const msg = data?.status?.error || (typeof data === "string" ? data : response.statusText);
            const error = new Error(`Ошибка Qdrant (${response.status}): ${msg}`);
            error.status = response.status >= 500 ? 503 : response.status;
            throw error;
        }
        return data;
    }

    async function health() {
        try {
            const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(4000) });
            return { ok: response.ok };
        } catch (error) {
            return { ok: false, error: error.message };
        }
    }

    async function createCollection(targetName, vectorSize, { signal } = {}) {
        await request(`/collections/${encodeURIComponent(targetName)}`, {
            method: "DELETE",
            allowNotFound: true,
            signal
        });
        await request(`/collections/${encodeURIComponent(targetName)}`, {
            method: "PUT",
            body: {
                vectors: {
                    size: vectorSize,
                    distance: "Cosine"
                }
            },
            signal
        });
    }

    async function recreateCollection(vectorSize, { signal } = {}) {
        await createCollection(collection, vectorSize, { signal });
    }

    async function upsertPoints(points, { signal, targetCollection = collection } = {}) {
        if (!points.length) return;
        await request(`/collections/${encodeURIComponent(targetCollection)}/points?wait=true`, {
            method: "PUT",
            body: { points },
            signal
        });
    }

    async function deleteCollection(targetName, { signal } = {}) {
        await request(`/collections/${encodeURIComponent(targetName)}`, {
            method: "DELETE",
            allowNotFound: true,
            signal
        });
    }

    async function atomicSwap(stagingCollection, aliasName = collection, { signal } = {}) {
        const aliasesData = await request("/aliases", { allowNotFound: true, signal });
        const aliases = aliasesData?.result?.aliases || [];
        const existingAlias = aliases.find(item => item.alias_name === aliasName);
        const previousBacking = existingAlias?.collection_name || null;

        if (!existingAlias) {
            // Если раньше существовала обычная коллекция с тем же именем (до перехода на alias), удаляем её перед созданием alias.
            const legacy = await request(`/collections/${encodeURIComponent(aliasName)}`, {
                allowNotFound: true,
                signal
            });
            if (legacy?.result) {
                await deleteCollection(aliasName, { signal });
            }
        }

        const actions = [];
        if (existingAlias) {
            actions.push({ delete_alias: { alias_name: aliasName } });
        }
        actions.push({
            create_alias: {
                collection_name: stagingCollection,
                alias_name: aliasName
            }
        });

        await request("/collections/aliases", {
            method: "POST",
            body: { actions },
            signal
        });

        if (previousBacking && previousBacking !== stagingCollection) {
            await deleteCollection(previousBacking, { signal }).catch(() => {});
        }
    }

    async function search(vector, { limit = 10, signal } = {}) {
        const col = encodeURIComponent(collection);
        let data = await request(`/collections/${col}/points/query`, {
            method: "POST",
            body: {
                query: vector,
                limit,
                with_payload: true
            },
            allowNotFound: true,
            signal
        });
        let rawPoints = data?.result?.points;
        if (!Array.isArray(rawPoints)) {
            data = await request(`/collections/${col}/points/search`, {
                method: "POST",
                body: {
                    vector,
                    limit,
                    with_payload: true
                },
                signal
            });
            rawPoints = data?.result || [];
        }
        return rawPoints.map(point => ({
            id: point.id,
            score: Number(point.score) || 0,
            payload: point.payload || {}
        }));
    }

    async function info() {
        try {
            const data = await request(`/collections/${encodeURIComponent(collection)}`, {
                allowNotFound: true
            });
            if (!data?.result) return null;
            return {
                status: data.result.status,
                pointsCount: data.result.points_count ?? data.result.vectors_count ?? 0
            };
        } catch {
            return null;
        }
    }

    return {
        collection,
        health,
        createCollection,
        recreateCollection,
        deleteCollection,
        atomicSwap,
        upsertPoints,
        search,
        info
    };
}
