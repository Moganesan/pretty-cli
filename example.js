#!/usr/bin/env node

/**
 * Example usage of Pretty CLI
 * 
 * This script demonstrates how to use the Pretty CLI programmatically
 */

import { DatabaseService } from './src/services/database.js';
import { AIService } from './src/services/ai.js';
import { ToolsService } from './src/services/tools.js';
import { ConfigService } from './src/config/index.js';
import path from 'path';

async function example() {
  console.log('🚀 Pretty CLI Example\n');

  // Initialize services
  const dataDirectory = path.join(process.cwd(), '.pretty-cli');
  const config = new ConfigService(dataDirectory);
  const db = new DatabaseService(dataDirectory);
  const ai = new AIService(
    config.getApiKey(),
    config.getModel(),
    config.getMaxTokens(),
    db
  );
  const tools = new ToolsService(db, process.cwd());

  // Create a session
  const session = await db.createSession({
    title: 'Example Session',
    messageCount: 0,
    promptTokens: 0,
    completionTokens: 0,
    cost: 0,
  });

  console.log(`📝 Created session: ${session.id}`);

  // Example prompts
  const prompts = [
    'What is the current project structure?',
    'Create a simple React component',
    'Add TypeScript types to the component',
    'Write a test for the component',
  ];

  for (const prompt of prompts) {
    console.log(`\n🤖 Processing: "${prompt}"`);
    
    try {
      // Get context files
      const contextFiles = await tools.getContextFiles(config.getContextPaths());
      
      // Generate response
      const { content, usage } = await ai.generateResponse(
        session.id,
        prompt,
        contextFiles
      );

      console.log(`✅ Response: ${content.substring(0, 100)}...`);
      console.log(`📊 Tokens: ${usage.inputTokens} input, ${usage.outputTokens} output`);
      console.log(`💰 Cost: $${(usage.inputTokens / 1000 * 0.003 + usage.outputTokens / 1000 * 0.015).toFixed(4)}`);

    } catch (error) {
      console.error(`❌ Error: ${error.message}`);
    }
  }

  // Show final statistics
  const finalSession = await db.getSession(session.id);
  const totalUsage = await db.getSessionUsage(session.id);
  
  console.log('\n📊 Final Statistics:');
  console.log(`Session: ${finalSession?.title}`);
  console.log(`Messages: ${finalSession?.messageCount}`);
  console.log(`Total Tokens: ${totalUsage.totalTokens.toLocaleString()}`);
  console.log(`Total Cost: $${(totalUsage.inputTokens / 1000 * 0.003 + totalUsage.outputTokens / 1000 * 0.015).toFixed(4)}`);

  console.log('\n✨ Example completed!');
}

// Run the example
example().catch(console.error); 