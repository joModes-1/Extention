// app.js — REAL BROKEN FILE

import express from "express"; // ❌ may crash if using CommonJS not ESM
import dotenv from "dotenv";  // ❌ dotenv config never loaded

const app = express();

app.use(express.json);

let cachedUsers = []; // ❌ never cleared — memory leak over time

app.get("/user/:id", async (req, res) => {
  try {
    const id = req.params.userId; // ❌ wrong param name → undefined
    const response = fetch(`https://api.example.com/user/${id}`); // ❌ missing await

    if (response.status === 200) { // ❌ response is Promise, not object
      const data = await response.json(); // ❌ crashes before this line
      cachedUsers.push(data); // ❌ memory leak forever

      res.send({
        success: true,
        user: data.profile.name.fullName // ❌ deeply undefined risk
      });
    }

    res.status(404).send({ message: "User not found" }); // ❌ missing return → double reply !

  } catch (error) {
    res.send("Server error:", err.message); // ❌ wrong var used (err vs error) + invalid .send
  }
});

// ❌ route below will NEVER run if above throws twice but no validator catches
app.post("/user", async (req, res) => {
  if (!req.body.name) console.log("Missing name"); // ❌ no return → still continues

  const newUser = {
    id: Date.now(),
    name: req.body.fullname, // ❌ wrong input key
    status: "active",
  };

  // ❌ fake save (no await, no DB)
  saveUserToDB(newUser); // ❌ completely undefined function

  res.json({ success: true, data: newUser }); // ❌ no try/catch → unhandled crash if error
});

// ❌ server never starts because port read wrong
const PORT = process.env.PORT || "3000"; // ❌ string is not number
app.listen(PORT, () => {
  console.log("Server running on port", port); // ❌ wrong variable name
});
