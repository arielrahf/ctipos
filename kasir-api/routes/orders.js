
const express = require("express");
const router = express.Router();
const db = require("../config/database");

router.post("/", async (req, res) =>    {
    const { order_type, items } = req.body || {};

    if (!["Dine In", "Take Away"].includes(order_type)) {
        return res.status(400).json({
            success: false,
            message: "Jenis pesanan tidak valid"
        });
    }

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
            success: false,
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
                message: "Detail produk atau jumlah pesanan tidak valid"
            });
        }
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const cart = new Map();

        for (const item of items) {
            const productId = Number(item.product_id);
            const quantity = Number(item.quantity);

            cart.set(
                productId,
                (cart.get(productId) || 0) + quantity
            );
        }

        const productIds = [...cart.keys()].sort((a, b) => a - b);

        let subtotal = 0;
        const orderDetails = [];

        for (const productId of productIds) {
            const quantity = cart.get(productId);

            const [products] = await connection.query(`
                SELECT id, name, price, stock_ready, stock_sold
                FROM products
                WHERE id = ?
                FOR UPDATE
            `, [productId]);

            if (products.length === 0) {
                throw new Error(
                    `Produk ID ${productId} tidak ditemukan`
                );
            }

            const product = products[0];
            const availableStock = Number(product.stock_ready);
            const price = Number(product.price);

            if (availableStock < quantity) {
                throw new Error(
                    `Stok ${product.name} tidak cukup. ` +
                    `Tersedia ${availableStock}, dipesan ${quantity}`
                );
            }

            const itemSubtotal = price * quantity;
            subtotal += itemSubtotal;

            orderDetails.push({
                product_id: productId,
                product_name: product.name,
                quantity,
                price,
                subtotal: itemSubtotal
            });
        }

        const tax = 0;
        const total = subtotal + tax;

        const [orderResult] = await connection.query(`
            INSERT INTO orders
            (order_type, subtotal, tax, total)
            VALUES (?, ?, ?, ?)
        `, [order_type, subtotal, tax, total]);

        const orderId = orderResult.insertId;

        for (const item of orderDetails) {
            await connection.query(`
                INSERT INTO order_items
                (
                    order_id,
                    product_id,
                    product_name,
                    quantity,
                    price,
                    subtotal
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `, [
                orderId,
                item.product_id,
                item.product_name,
                item.quantity,
                item.price,
                item.subtotal
            ]);

            const [updateResult] = await connection.query(`
                UPDATE products
                SET
                    stock_ready = stock_ready - ?,
                    stock_sold = stock_sold + ?
                WHERE id = ?
                  AND stock_ready >= ?
            `, [
                item.quantity,
                item.quantity,
                item.product_id,
                item.quantity
            ]);

            if (updateResult.affectedRows !== 1) {
                throw new Error(
                    `Gagal memperbarui stok ${item.product_name}`
                );
            }
        }

        await connection.commit();

        res.status(201).json({
            success: true,
            message: "Checkout berhasil",
            data: {
                order_id: orderId,
                order_type,
                subtotal,
                tax,
                total,
                items: orderDetails
            }
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("Checkout error:", error);

        res.status(400).json({
            success: false,
            message: error.message || "Checkout gagal"
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});

router.get("/", async (req, res) => {
    try {
        const [orders] = await db.query(`
            SELECT *
            FROM orders
            ORDER BY id DESC
        `);

        res.json({
            success: true,
            data: orders
        });

    } catch (error) {
        console.error("Error mengambil transaksi:", error);

        res.status(500).json({
            success: false,
            message: "Gagal mengambil data transaksi"
        });
    }
});

module.exports = router;
