import axios, { AxiosInstance } from 'axios';
import { ValidationRequest, ValidationResult, Issue } from '../types/shared';

export class LocalAIClient {
    private provider: string;
    private apiKey: string;
    private model: string;

    constructor(provider: string, apiKey: string, model: string) {
        this.provider = provider.toLowerCase();
        this.apiKey = apiKey;
        this.model = model || this.getDefaultModel(this.provider);
    }

    private getDefaultModel(provider: string): string {
        switch (provider) {
            case 'anthropic': return 'claude-3-5-sonnet-20240620';
            case 'openai': return 'gpt-4o';
            case 'openrouter': return 'anthropic/claude-3.5-sonnet';
            default: return 'gpt-4o';
        }
    }

    async validateLocally(request: ValidationRequest): Promise<ValidationResult> {
        const prompt = this.buildPrompt(request);
        const systemPrompt = `You are an expert software engineer and security researcher. 
Review the following code and identify bugs, security vulnerabilities, and performance issues.
Return your response ONLY as a JSON object in this format:
{
  "issues": [
    {
      "severity": "critical" | "major" | "minor" | "info",
      "message": "Detailed description",
      "line": 1,
      "column": 1,
      "source": "Villa-Local",
      "ruleId": "optional-id"
    }
  ]
}`;

        try {
            const response = await this.callApi(systemPrompt, prompt);
            return this.parseResponse(response, request.fileName || 'unknown');
        } catch (error: any) {
            console.error('[LocalAIClient] Direct AI call failed:', error.response?.data || error.message);
            throw new Error(`Local AI validation failed: ${error.message}`);
        }
    }

    private async callApi(system: string, user: string): Promise<string> {
        if (this.provider === 'openrouter') {
            return this.callOpenRouter(system, user);
        } else if (this.provider === 'openai') {
            return this.callOpenAI(system, user);
        } else if (this.provider === 'anthropic') {
            return this.callAnthropic(system, user);
        }
        throw new Error(`Provider ${this.provider} not supported for local validation yet.`);
    }

    private async callOpenRouter(system: string, user: string): Promise<string> {
        const resp = await axios.post('https://openrouter.ai/api/v1/chat/completions', {
            model: this.model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user }
            ],
            response_format: { type: 'json_object' }
        }, {
            headers: {
                'Authorization': `Bearer ${this.apiKey}`,
                'HTTP-Referer': 'https://villacode.site',
                'X-Title': 'Villa Code Extension'
            }
        });
        return resp.data.choices[0].message.content;
    }

    private async callOpenAI(system: string, user: string): Promise<string> {
        const resp = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: this.model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user }
            ],
            response_format: { type: 'json_object' }
        }, {
            headers: { 'Authorization': `Bearer ${this.apiKey}` }
        });
        return resp.data.choices[0].message.content;
    }

    private async callAnthropic(system: string, user: string): Promise<string> {
        // Anthropic uses a different structure and doesn't support json_object mode as cleanly via REST
        const resp = await axios.post('https://api.anthropic.com/v1/messages', {
            model: this.model,
            max_tokens: 4096,
            system: system,
            messages: [{ role: 'user', content: user }]
        }, {
            headers: {
                'x-api-key': this.apiKey,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json'
            }
        });
        return resp.data.content[0].text;
    }

    private buildPrompt(request: ValidationRequest): string {
        return `Please review the following ${request.language} code in file "${request.fileName}":

\`\`\`${request.language}
${request.content}
\`\`\`

Provide a professional review with actionable issues.`;
    }

    private parseResponse(content: string, fileName: string): ValidationResult {
        try {
            // Find JSON in response if model wrapped it in text
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            const jsonStr = jsonMatch ? jsonMatch[0] : content;
            const parsed = JSON.parse(jsonStr);
            
            const issues: Issue[] = (parsed.issues || []).map((i: any) => ({
                ...i,
                fileName,
                range: i.range || {
                    startLine: i.line || 1,
                    startCol: i.column || 1,
                    endLine: i.line || 1,
                    endCol: (i.column || 1) + 10
                }
            }));

            return {
                issues,
                rawIssues: [],
                metadata: {
                    validatorVersion: 'Local-AI-1.0',
                    executionTime: 0,
                    validatorsUsed: [`local-${this.provider}`]
                }
            };
        } catch (e) {
            console.error('[LocalAIClient] Failed to parse AI response:', content);
            throw new Error('AI returned an invalid response format.');
        }
    }
}
