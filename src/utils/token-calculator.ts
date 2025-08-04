import { TokenUsage } from '../types/index.js';

export class TokenCalculator {
  private static readonly INPUT_COST_PER_1K = 0.003; // Claude 3 Sonnet input cost
  private static readonly OUTPUT_COST_PER_1K = 0.015; // Claude 3 Sonnet output cost

  /**
   * Calculate the cost of token usage
   */
  static calculateCost(usage: TokenUsage): number {
    const inputCost = (usage.inputTokens / 1000) * this.INPUT_COST_PER_1K;
    const outputCost = (usage.outputTokens / 1000) * this.OUTPUT_COST_PER_1K;
    return inputCost + outputCost;
  }

  /**
   * Estimate tokens from text (rough approximation)
   */
  static estimateTokens(text: string): number {
    // Rough estimation: 1 token ≈ 4 characters
    return Math.ceil(text.length / 4);
  }

  /**
   * Format token usage for display
   */
  static formatUsage(usage: TokenUsage): string {
    return `${usage.inputTokens.toLocaleString()} input, ${usage.outputTokens.toLocaleString()} output (${usage.totalTokens.toLocaleString()} total)`;
  }

  /**
   * Format cost for display
   */
  static formatCost(usage: TokenUsage): string {
    const cost = this.calculateCost(usage);
    return `$${cost.toFixed(4)}`;
  }

  /**
   * Check if usage exceeds limits
   */
  static checkLimits(usage: TokenUsage, maxTokens: number): boolean {
    return usage.totalTokens <= maxTokens;
  }
} 