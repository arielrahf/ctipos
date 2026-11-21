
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

module.exports = router;
