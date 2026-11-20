
const express = require("express");
const cors = require("cors");
require("dotenv").config();

const db = require("./config/database");
const requireKasir = require("./auth");

const app = express();

app.use(cors());
app.use(express.json());
app.use("/api", requireKasir);

app.use("/api/products", require("./routes/products"));
app.use("/api/ingredients", require("./routes/ingredients"));
app.use("/api/orders", require("./routes/orders"));

app.get("/", (req, res) => {
    res.json({
        message: "KoPinisi API berjalan!",
        database: "KoPinisi"
    });
});

app.get("/api/test-db", async (req, res) => {
    try {
        const [rows] = await db.query("SELECT DATABASE() AS database_name");

        res.json({
            success: true,
            message: "Database berhasil terhubung",
            database: rows[0].database_name
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`KoPinisi berjalan di http://localhost:${PORT}`);
});
