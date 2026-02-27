const express = require('express');
const fs = require('fs');
const path = require('path');

// Load .env manually
const envPath = path.join(__dirname, '..', '..', '.env');
const envContent = fs.readFileSync(envPath, 'utf-8');
envContent.split('\n').forEach(line => {
  const [key, val] = line.split('=');
  if (key && val) process.env[key.trim()] = val.trim();
});

const app = express();
app.use(express.json());

// Direct API call to Groq
async function callAI(code, fileName) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not set');

  const prompt = `Analyze this code for bugs. Quote exact problematic lines.

File: ${fileName}
\`\`\`typescript
${code}
\`\`\`

Find real bugs only. Return JSON: [{"line": 1, "code": "exact code", "issue": "explanation", "severity": "critical|major|minor"}]`;

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: 'You are a precise code reviewer.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.1,
      max_tokens: 1500,
      response_format: { type: 'json_object' }
    })
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.status}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

// Validate endpoint
app.post('/validate', async (req, res) => {
  const { filePath } = req.body;
  
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(400).json({ error: 'Invalid file path' });
  }

  const code = fs.readFileSync(filePath, 'utf-8');
  const startTime = Date.now();

  try {
    const aiResponse = await callAI(code, path.basename(filePath));
    const parsed = JSON.parse(aiResponse);
    const issues = parsed.issues || [];

    // Verify each issue
    const lines = code.split('\n');
    const verifiedIssues = issues.map(issue => {
      const lineNum = issue.line;
      const actualLine = lines[lineNum - 1]?.trim();
      const claimed = issue.code?.substring(0, 30);
      
      return {
        ...issue,
        verification: {
          lineExists: !!actualLine,
          codeMatches: actualLine?.includes(claimed) || false,
          actualLine: actualLine?.substring(0, 50)
        }
      };
    });

    res.json({
      file: filePath,
      duration: Date.now() - startTime,
      issuesFound: issues.length,
      issues: verifiedIssues
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = 3456;
app.listen(PORT, () => {
  console.log(`🚀 Minimal AI Validator running on http://localhost:${PORT}`);
  console.log(`🔑 Using API key: ${process.env.GROQ_API_KEY?.substring(0, 10)}...`);
});
