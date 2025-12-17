const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY || "your-groq-api-key-here",
  baseURL: "https://api.groq.com/openai/v1",
});

async function run() {
  try {
    console.log("🚀 Testing Groq Llama 3.3 70B...\n");
    
    // Test basic chat completion
    console.log("💬 Testing chat completion...");
    const res = await client.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello! Quick test for code validation." }],
      max_tokens: 100,
      temperature: 0.3
    });

    console.log("✅ Response:", res.choices[0].message.content);
    console.log("   Tokens used:", res.usage.total_tokens);
    
    // Test code validation prompt
    console.log("\n🔍 Testing code validation...");
    const codeTest = await client.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [
        {
          role: "system",
          content: "You are a rigorous code reviewer. Analyze code and return valid JSON only."
        },
        { 
          role: "user", 
          content: `Analyze this JavaScript code for errors and return JSON:

var x = 5
if(x = 10) {
    console.log("test")
}
eval("dangerous code")

Return format: {"issues": [{"type": "error", "severity": "major", "message": "description", "line": 1}]}`
        }
      ],
      max_tokens: 500,
      temperature: 0.1
    });

    console.log("🔍 Code Analysis:", codeTest.choices[0].message.content);
    console.log("   Tokens used:", codeTest.usage.total_tokens);
    
    console.log("\n🎉 Groq Llama 3.3 70B test successful!");
    console.log("\n💡 Benefits of Llama 3.3 70B:");
    console.log("   - 70B parameters = very smart");
    console.log("   - Ultra-fast on Groq infrastructure");
    console.log("   - Excellent code understanding");
    console.log("   - Strong reasoning capabilities");
    console.log("   - FREE with Groq's generous limits");
    
  } catch (err) {
    console.error("❌ Error:", err.message);
    if (err.response) {
      console.error("Response status:", err.response.status);
      console.error("Response data:", err.response.data);
    }
  }
}

run();
