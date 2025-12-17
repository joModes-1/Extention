const { Validator } = require('@ai-validator/validator-sdk');
const OpenAI = require('openai');

class GroqDeepSeekValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'groq-llama-70b',
      version: '1.0.0',
      type: 'code',
      source: 'groq-llama-70b',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        requiresModel: 'llama-3.3-70b-versatile',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx']
      },
      description: 'Groq Llama 3.3 70B AI-powered code validation with advanced reasoning'
    };

    // Initialize Groq client if API key is provided
    if (config.apiKey || process.env.GROQ_API_KEY) {
      this.client = new OpenAI({
        apiKey: config.apiKey || process.env.GROQ_API_KEY,
        baseURL: 'https://api.groq.com/openai/v1'
      });
    }

    this.model = config.model || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    this.temperature = config.temperature || 0.2; // Lower temperature for consistent JSON
    this.maxTokens = config.maxTokens || 4096; // Increase for complete responses
  }

  async validate(input, context) {
    if (!this.client) {
      return { issues: [], metadata: { error: 'Groq API key not configured' } };
    }

    // Check privacy mode
    if (context.privacyMode === 'local-only') {
      return { issues: [], metadata: { skipped: true, reason: 'Privacy mode: local-only' } };
    }

    const startTime = Date.now();
    const issues = [];
    let tokensUsed = 0;

    try {
      const prompt = this.buildPrompt(input);
      
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: 'You are a PRECISE code reviewer who fixes ONLY the specific issues found. NEVER rewrite entire functions or files. Your fixes must be MINIMAL and TARGETED - change ONLY what is broken, nothing else. If a line has an undefined variable, fix ONLY that variable. If there\'s a missing await, add ONLY the await. Do NOT restructure, reformat, or rewrite code beyond the specific issue. Output VALID JSON ONLY.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: this.temperature,
        max_tokens: this.maxTokens,
        response_format: { type: 'json_object' }
      });

      tokensUsed = completion.usage?.total_tokens || 0;
      
      const response = JSON.parse(completion.choices[0].message.content);
      
      // Convert response to our issue format
      if (response.issues && Array.isArray(response.issues)) {
        for (const issue of response.issues) {
          issues.push(this.createIssue({
            message: issue.message,
            severity: this.mapSeverity(issue.severity),
            confidence: issue.confidence || 0.7,
            range: {
              startLine: issue.line || 1,
              startCol: issue.column || 1,
              endLine: issue.endLine || issue.line || 1,
              endCol: issue.endColumn || issue.column || 1
            },
            suggestedFix: issue.fix ? {
              description: issue.fix.description,
              replacement: issue.fix.replacement,
              range: {
                startLine: issue.line || 1,
                startCol: issue.column || 1,
                endLine: issue.endLine || issue.line || 1,
                endCol: issue.endColumn || issue.column || 1
              }
            } : undefined,
            tags: this.getTags(issue),
            metadata: {
              model: this.model,
              category: issue.category
            }
          }));
        }
      }
    } catch (error) {
      console.error('OpenAI validation error:', error);
      return {
        issues: [],
        metadata: {
          error: error.message,
          validatorVersion: this.manifest.version,
          executionTime: Date.now() - startTime
        }
      };
    }

    return {
      issues,
      metadata: {
        validatorVersion: this.manifest.version,
        executionTime: Date.now() - startTime,
        tokensUsed
      }
    };
  }

  buildPrompt(input, context) {
    const language = input.language || 'javascript';
    const maxIssues = context?.maxIssues || 10;
    
    // Limit code size to avoid token issues
    const codeToAnalyze = input.content.length > 3000 ? input.content.substring(0, 3000) + '\n... [truncated]' : input.content;
    
    // Add line numbers for precise targeting
    const numberedCode = codeToAnalyze.split('\n').map((line, i) => `${i + 1}: ${line}`).join('\n');
    
    return `Analyze this ${language} code for critical issues. Return ONLY valid JSON.

IMPORTANT RULES:
1. Generate TARGETED fixes - only the specific line or small section that needs fixing
2. DO NOT rewrite the entire file or large sections
3. Keep original code structure and logic
4. Fix ONLY the specific issue, not unrelated code
5. Replacement should be the MINIMAL change needed

CODE WITH LINE NUMBERS:
\`\`\`${language}
${numberedCode}
\`\`\`

Return JSON with max ${maxIssues} most important issues:
{
  "issues": [
    {
      "severity": "critical|major|minor",
      "category": "security|logic|performance", 
      "message": "Brief description of the specific issue",
      "line": N,
      "endLine": N,
      "column": 1,
      "endColumn": 100,
      "confidence": 0.0-1.0,
      "fix": {
        "description": "How to fix this specific issue",
        "replacement": "ONLY the fixed line/fragment, NOT entire blocks or file"
      }
    }
  ]
}

Example good fix: 
- Issue: "Undefined variable 'y' on line 5"
- Replacement: "console.log(x);" (just fix the variable name)

Example bad fix:
- Issue: "Undefined variable on line 5" 
- Replacement: "function rewrittenFunction() { ... 50 lines ... }" (DON'T DO THIS)`;
  }

  mapSeverity(severity) {
    const mapping = {
      'critical': 'critical',
      'high': 'major',
      'major': 'major',
      'medium': 'minor',
      'minor': 'minor',
      'low': 'info',
      'info': 'info'
    };
    return mapping[severity?.toLowerCase()] || 'info';
  }

  getTags(issue) {
    const tags = [];
    
    if (issue.category) {
      tags.push(issue.category.toLowerCase());
    }
    
    // Add tags based on keywords in message
    const message = issue.message?.toLowerCase() || '';
    if (message.includes('sql') || message.includes('injection') || message.includes('xss')) {
      tags.push('security');
    }
    if (message.includes('performance') || message.includes('optimization')) {
      tags.push('performance');
    }
    if (message.includes('accessibility') || message.includes('a11y')) {
      tags.push('accessibility');
    }
    
    return tags;
  }

  estimateCost(tokensUsed) {
    // Rough estimate: $0.01 per 1K tokens for GPT-4 Turbo
    return (tokensUsed / 1000) * 0.01;
  }

  async health() {
    if (!this.client) {
      return { ok: false, details: 'API key not configured' };
    }

    try {
      // Test with a minimal request
      await this.client.models.retrieve(this.model);
      return { ok: true, details: { model: this.model } };
    } catch (error) {
      return { ok: false, details: error.message };
    }
  }

  get timeBudgetMs() {
    return 15000; // 15 seconds for AI calls
  }

  get priority() {
    return 30; // Lower priority than local validators
  }
}

module.exports = GroqDeepSeekValidator;
