const OpenAI = require("openai");
const dotenv = require("dotenv");
const { v4: uuidv4 } = require("uuid");

dotenv.config();

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  organization: process.env.OPENAI_ORG_ID,
  baseURL: "https://api.openai.com",
});

async function run() {
  try {
    console.log("Testing DeepSeek API connection...");
    
    const res = await client.chat.completions.create({
      model: "deepseek-chat",
      messages: [{ role: "user", content: "Hello DeepSeek! Quick test for code validation." }],
      max_tokens: 100,
      temperature: 0.3
    });

    console.log("Response:", res.choices[0].message.content);
    console.log("Tokens used:", res.usage.total_tokens);
    
    const codeTest = await client.chat.completions.create({
      model: "deepseek-chat",
      messages: [
        {
          role: "system",
          content: "You are a rigorous code reviewer. Analyze code and return valid JSON only."
        },
        { 
          role: "user", 
          content: `Analyze this JavaScript code for errors and return JSON:

var x = 5
if(x === 10) {
    console.log("test")
}
// Removed eval function

Return format: {"issues": [{"type": "error", "severity": "major", "message": "description", "line": 1}]}`
        }
      ],
      max_tokens: 500,
      temperature: 0.1
    });

    console.log("Code Analysis:", codeTest.choices[0].message.content);
    console.log("Tokens used:", codeTest.usage.total_tokens);
    
    const models = await client.models.list();
    console.log("Available models:");
    models.data.forEach(m => console.log(" -", m.id));
    
    console.log("DeepSeek integration test successful!");
    console.log("Benefits of DeepSeek:");
    console.log("   - Very fast inference");
    console.log("   - Much cheaper than OpenAI");
    console.log("   - Excellent code understanding");
    console.log("   - Strong reasoning capabilities");
    
  } catch (err) {
    console.error("Error:", err.message);
    if (err.response) {
      console.error("Response status:", err.response.status);
      console.error("Response data:", err.response.data);
    }
  }
}

run();