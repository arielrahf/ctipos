
const express = require("express");
const router = express.Router();
const db = require("../config/database");

// GET: Mengambil semua data produk
router.get("/", async (req, res) => {
    try {
        const [products] = await db.query(`
            SELECT
                p.id,
                p.name,
                p.description,
                p.price,
                p.category_id,
                c.name AS category_name,
                p.stock_ready,
                p.stock_sold,
                p.image_url,
                p.created_at,
                p.updated_at
            FROM products p
            LEFT JOIN categories c
                ON p.category_id = c.id
            ORDER BY p.id ASC
        `);

        res.json({
            success: true,
            data: products
        });

    } catch (error) {
        console.error("Error mengambil produk:", error);

        res.status(500).json({
            success: false,
            message: "Gagal mengambil data produk"
        });
    }
});

// PUT: Mengubah stok tersedia secara manual
router.put("/:id/stock", async (req, res) => {
    const productId = Number(req.params.id);
    const stockReady = Number(req.body.stock_ready);

    if (
        !Number.isSafeInteger(productId) ||
        productId <= 0
    ) {
        return res.status(400).json({
            success: false,
            message: "ID produk tidak valid"
        });
    }

    if (
        req.body.stock_ready === undefined ||
        req.body.stock_ready === null ||
        req.body.stock_ready === "" ||
        !Number.isSafeInteger(stockReady) ||
        stockReady < 0
    ) {
        return res.status(400).json({
            success: false,
            message: "Stok harus berupa angka bulat dan tidak boleh minus"
        });
    }

    try {
        const [result] = await db.query(`
            UPDATE products
            SET stock_ready = ?
            WHERE id = ?
        `, [stockReady, productId]);

        if (result.affectedRows === 0) {
            const [products] = await db.query(`
                SELECT id FROM products WHERE id = ?
            `, [productId]);

            if (products.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Produk tidak ditemukan"
                });
            }
        }

        res.json({
            success: true,
            message: "Stok berhasil diperbarui",
            data: {
                id: productId,
                stock_ready: stockReady
            }
        });

    } catch (error) {
        console.error("Error memperbarui stok:", error);

        res.status(500).json({
            success: false,
            message: "Gagal memperbarui stok"
        });
    }
});

module.exports = router;
