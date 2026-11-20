
const express = require("express");
const router = express.Router();
const db = require("../config/database");

router.get("/", async (req, res) => {
    try {
        const [data] = await db.query(`
            SELECT id, name, stock, unit
            FROM ingredients
            ORDER BY id DESC
        `);

        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

router.post("/check-availability", async (req, res) => {
    try {
        const { items } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                available: false,
                message: "Keranjang masih kosong"
            });
        }

        for (const item of items) {
            if (
                !Number.isSafeInteger(Number(item.product_id)) ||
                Number(item.product_id) <= 0 ||
                !Number.isSafeInteger(Number(item.quantity)) ||
                Number(item.quantity) <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    available: false,
                    message: "Data produk atau jumlah pesanan tidak valid"
                });
            }
        }

        const requirements = new Map();

        for (const item of items) {
            const productId = Number(item.product_id);
            const quantity = Number(item.quantity);

            const [products] = await db.query(
                "SELECT id, name FROM products WHERE id = ?",
                [productId]
            );

            if (products.length === 0) {
                return res.status(404).json({
                    success: false,
                    available: false,
                    message: `Produk ID ${productId} tidak ditemukan`
                });
            }

            const [recipes] = await db.query(`
                SELECT
                    pr.ingredient_id,
                    pr.quantity,
                    i.name AS ingredient_name,
                    i.stock,
                    i.unit
                FROM product_recipes pr
                JOIN ingredients i ON i.id = pr.ingredient_id
                WHERE pr.product_id = ?
            `, [productId]);

            if (recipes.length === 0) {
                return res.status(400).json({
                    success: false,
                    available: false,
                    message: `Resep ${products[0].name} belum tersedia`
                });
            }

            for (const recipe of recipes) {
                const ingredientId = Number(recipe.ingredient_id);
                const required = Number(recipe.quantity) * quantity;

                if (!requirements.has(ingredientId)) {
                    requirements.set(ingredientId, {
                        name: recipe.ingredient_name,
                        stock: Number(recipe.stock),
                        unit: recipe.unit,
                        required: 0
                    });
                }

                requirements.get(ingredientId).required += required;
            }
        }

        const shortages = [];

        for (const ingredient of requirements.values()) {
            if (ingredient.stock < ingredient.required) {
                shortages.push({
                    name: ingredient.name,
                    stock: ingredient.stock,
                    required: ingredient.required,
                    unit: ingredient.unit
                });
            }
        }

        if (shortages.length > 0) {
            const details = shortages.map(item => {
                const stock = item.stock.toLocaleString("id-ID", {
                    maximumFractionDigits: 2
                });

                const required = item.required.toLocaleString("id-ID", {
                    maximumFractionDigits: 2
                });

                return `${item.name}: tersedia ${stock} ${item.unit}, dibutuhkan ${required} ${item.unit}`;
            });

            return res.json({
                success: true,
                available: false,
                message: "Stok bahan baku tidak mencukupi:\n" + details.join("\n"),
                shortages
            });
        }

        res.json({
            success: true,
            available: true,
            message: "Stok bahan baku mencukupi"
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            available: false,
            message: error.message
        });
    }
});

router.post("/", async (req, res) => {
    try {
        const { name, stock, unit } = req.body;

        if (
            !name?.trim() ||
            !unit?.trim() ||
            !Number.isFinite(Number(stock)) ||
            Number(stock) < 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Data bahan baku tidak valid"
            });
        }

        const [result] = await db.query(`
            INSERT INTO ingredients
            (name, stock, unit, created_at, updated_at)
            VALUES (?, ?, ?, NOW(), NOW())
        `, [name.trim(), stock, unit.trim()]);

        res.status(201).json({
            success: true,
            message: "Bahan baku berhasil ditambahkan",
            id: result.insertId
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

router.post("/:id/stock-in", async (req, res) => {
    const { quantity, description } = req.body;

    if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
        return res.status(400).json({
            success: false,
            message: "Jumlah stok harus lebih dari 0"
        });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [result] = await connection.query(`
            UPDATE ingredients
            SET stock = stock + ?, updated_at = NOW()
            WHERE id = ?
        `, [quantity, req.params.id]);

        if (result.affectedRows === 0) {
            throw new Error("Bahan baku tidak ditemukan");
        }

        await connection.query(`
            INSERT INTO stock_movements
            (ingredient_id, type, quantity, description, created_at)
            VALUES (?, 'IN', ?, ?, NOW())
        `, [
            req.params.id,
            quantity,
            description || "Penambahan stok"
        ]);

        await connection.commit();

        res.json({
            success: true,
            message: "Stok berhasil ditambahkan"
        });
    } catch (error) {
        await connection.rollback();

        res.status(400).json({
            success: false,
            message: error.message
        });
    } finally {
        connection.release();
    }
});

router.post("/:id/stock-out", async (req, res) => {
    const { quantity, description } = req.body;

    if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
        return res.status(400).json({
            success: false,
            message: "Jumlah stok harus lebih dari 0"
        });
    }

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [ingredients] = await connection.query(`
            SELECT id, name, stock
            FROM ingredients
            WHERE id = ?
            FOR UPDATE
        `, [req.params.id]);

        if (ingredients.length === 0) {
            throw new Error("Bahan baku tidak ditemukan");
        }

        const ingredient = ingredients[0];

        if (Number(ingredient.stock) < Number(quantity)) {
            throw new Error("Stok tidak mencukupi");
        }

        await connection.query(`
            UPDATE ingredients
            SET stock = stock - ?, updated_at = NOW()
            WHERE id = ?
        `, [quantity, req.params.id]);

        await connection.query(`
            INSERT INTO stock_movements
            (ingredient_id, type, quantity, description, created_at)
            VALUES (?, 'OUT', ?, ?, NOW())
        `, [
            req.params.id,
            quantity,
            description || "Pengurangan stok manual"
        ]);

        await connection.commit();

        res.json({
            success: true,
            message: "Stok berhasil dikurangi"
        });
    } catch (error) {
        await connection.rollback();

        res.status(400).json({
            success: false,
            message: error.message
        });
    } finally {
        connection.release();
    }
});

router.get("/movements/history", async (req, res) => {
    try {
        const [data] = await db.query(`
            SELECT
                sm.id,
                i.name AS ingredient_name,
                sm.type,
                sm.quantity,
                i.unit,
                sm.description,
                sm.created_at
            FROM stock_movements sm
            JOIN ingredients i ON sm.ingredient_id = i.id
            ORDER BY sm.id DESC
        `);

        res.json({
            success: true,
            data
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

module.exports = router;
