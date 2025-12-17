const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || "your-openai-api-key-here",
});

async function listModels() {
  try {
    
    const models = await client.models.list();
    
    
    const sortedModels = models.data.sort((a, b) => a.id.localeCompare(b.id));
    
    const gptModels = [];
    const otherModels = [];
    
    sortedModels.forEach(model => {
      if (model.id.includes('gpt')) {
        gptModels.push(model);
      } else {
        otherModels.push(model);
      }
    });
    
    
    if (gptModels.length > 0) {
      const testModel = gptModels[0].id;
      
      try {
        const testResponse = await client.chat.completions.create({
          model: testModel,
          messages: [{ role: "user", content: "Hello! Just testing if this model works." }],
          max_tokens: 30
        });
        
      } catch (error) {
      }
    } else {
    }
    
  } catch (error) {
    
    if (error.code === 'invalid_api_key') {
    } else if (error.code === 'insufficient_quota') {
    } else {
    }
  }
}

listModels();