const { Validator } = require('@ai-validator/validator-sdk');
const OpenAI = require('openai');

class GroqValidator extends Validator {
  constructor(config = {}) {
    super();
    this.manifest = {
      name: 'groq-llama',
      version: '1.0.0',
      type: 'code',
      source: 'groq-llama',
      capabilities: {
        supportsIncremental: true,
        supportsFixes: true,
        requiresNetwork: true,
        requiresModel: 'llama-3.1-8b-instant',
        supportedLanguages: ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c++', 'jsx', 'tsx', 'kotlin'],
        supportsRewrite: true
      },
      description: 'Groq Llama 3 AI-powered code validation and enhancement'
    };
    
    // Initialize Groq client if API key is provided
    const apiKey = config.apiKey || process.env.GROQ_API_KEY;
    if (apiKey) {
      this.client = new OpenAI({
        apiKey: apiKey,
        baseURL: 'https://api.groq.com/openai/v1'
      });
    }

    this.model = config.model || process.env.GROQ_MODEL || 'llama-3.1-8b-instant';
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
      
      // Generate content with Groq
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: 'You are a rigorous code reviewer focused on correctness, security, and best practices. Output VALID JSON ONLY.'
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

      const content = completion.choices[0].message.content;
      
      // Get token usage
      if (completion.usage) {
        tokensUsed = completion.usage.total_tokens;
      }
      
      const analysis = this.parseResponse(content);
      
      // Process issues found by Gemini
      if (analysis.issues && Array.isArray(analysis.issues)) {
        for (const issue of analysis.issues) {
          issues.push({
            type: issue.type || 'code',
            severity: this.mapSeverity(issue.severity),
            message: issue.message,
            range: issue.location ? {
              startLine: issue.location.line || 1,
              startCol: issue.location.column || 0,
              endLine: issue.location.endLine || issue.location.line || 1,
              endCol: issue.location.endColumn || 0
            } : undefined,
            suggestedFix: issue.fix ? {
              description: issue.fix.description,
              replacement: issue.fix.code,
              range: issue.fix.range || issue.location
            } : undefined,
            source: 'gemini-pro',
            confidence: issue.confidence || 0.82,
            ruleId: issue.rule || 'gemini-analysis',
            tags: issue.tags || ['ai-generated', 'gemini']
          });
        }
      }

      // Layer 3 Special: Generate complete rewrite if needed
      let enhancedCode = null;
      if (context.collaborativeMode && analysis.enhancedCode) {
        enhancedCode = analysis.enhancedCode;
      }

      const executionTime = Date.now() - startTime;

      return {
        issues,
        metadata: {
          validatorName: 'gemini-pro',
          validatorVersion: this.manifest.version,
          executionTime,
          tokensUsed,
          costEstimate: this.calculateCost(tokensUsed),
          model: process.env.GEMINI_MODEL || 'gemini-pro',
          confidence: 0.85,
          enhancedCode, // For Layer 3 consensus
          rewrite: enhancedCode // Alternative property name
        }
      };
    } catch (error) {
      console.error('Gemini validation error:', error);
      return {
        issues: [],
        metadata: {
          error: error.message,
          executionTime: Date.now() - startTime
        }
      };
    }
  }

  buildPrompt(input) {
    const { content, language, fileName } = input;
    
    // Limit code size to avoid token issues
    const codeToAnalyze = content.length > 3000 ? content.substring(0, 3000) + '\n... [truncated]' : content;
    
    return `Analyze this ${language || 'code'} code for critical issues. Return ONLY valid JSON.

Code:
\`\`\`
${codeToAnalyze}
\`\`\`

Return JSON with max 10 most important issues:
{
  "issues": [
    {
      "type": "bug|security|performance|style",
      "severity": "critical|major|minor",
      "message": "Brief description",
      "location": {"line": N, "column": N},
      "fix": {"description": "How to fix", "code": "snippet"},
      "confidence": 0.0-1.0
    }
  ]
}`;
  }

  parseResponse(content) {
    try {
      // Try to extract JSON from the response
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      
      // If no JSON found, return empty analysis
      return { issues: [], summary: content };
    } catch (error) {
      console.error('Failed to parse Gemini response:', error);
      return { issues: [], summary: content };
    }
  }

  mapSeverity(severity) {
    const severityMap = {
      'critical': 'critical',
      'high': 'major',
      'major': 'major',
      'medium': 'minor',
      'minor': 'minor',
      'low': 'info',
      'info': 'info'
    };
    return severityMap[severity?.toLowerCase()] || 'minor';
  }

  calculateCost(tokens) {
    // Gemini Pro pricing (approximate - often free tier available)
    const costPer1kTokens = 0.00025; // Very low cost
    return (tokens / 1000) * costPer1kTokens;
  }
}

module.exports = GroqValidator;
