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

// Direct API call to ANTHROPIC (not Groq)
async function callAI(code, fileName) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');

  const prompt = `Analyze this code for bugs. Quote exact problematic lines.

File: ${fileName}
\`\`\`typescript
${code}
\`\`\`

Find real bugs only. Return JSON: [{"line": 1, "code": "exact code", "issue": "explanation", "severity": "critical|major|minor"}]`;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'claude-3-sonnet-20240229',
      max_tokens: 1500,
      messages: [
        { role: 'user', content: prompt }
      ]
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`API error: ${response.status} - ${errorText}`);
  }

  const data = await response.json();
  // Anthropic returns content in different format
  return data.content[0].text;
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
    // Extract JSON from response (Claude may wrap it in markdown)
    const jsonMatch = aiResponse.match(/\[[\s\S]*\]/);
    const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : [];
    const issues = Array.isArray(parsed) ? parsed : (parsed.issues || []);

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
      model: 'claude-3-5-sonnet',
      issuesFound: issues.length,
      issues: verifiedIssues
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = 3457;
app.listen(PORT, () => {
  console.log(`🚀 Minimal AI Validator (ANTHROPIC) running on http://localhost:${PORT}`);
  console.log(`🔑 Using API key: ${process.env.ANTHROPIC_API_KEY?.substring(0, 10)}...`);
});
