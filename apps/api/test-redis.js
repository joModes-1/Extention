const { createClient } = require('redis');

async function testRedisConnection() {
    console.log('🔍 Testing Redis connection...');
    
    // Test 1: Using REDIS_URL (like our current code)
    console.log('\n=== Test 1: Using REDIS_URL ===');
    const redisUrl = process.env.REDIS_URL || 'rediss://default:H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr@redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com:15687';
    console.log('URL:', redisUrl);
    
    try {
        const url = new URL(redisUrl);
        console.log('Parsed URL:', {
            protocol: url.protocol,
            username: url.username,
            password: url.password ? '***' : 'none',
            hostname: url.hostname,
            port: url.port
        });
        
        const client1 = createClient({
            username: url.username || 'default',
            password: url.password,
            socket: {
                host: url.hostname,
                port: parseInt(url.port) || 15687,
                tls: url.protocol === 'rediss:',
                rejectUnauthorized: false,
                connectTimeout: 5000,
                reconnectStrategy: (retries) => {
                    console.log(`Reconnect attempt ${retries}`);
                    if (retries >= 3) return false;
                    return Math.min(retries * 300, 1000);
                }
            }
        });
        
        console.log('🚀 Connecting via REDIS_URL method...');
        await client1.connect();
        console.log('✅ Connected successfully via REDIS_URL!');
        
        // Test basic operations
        await client1.set('test-key', 'test-value');
        const result = await client1.get('test-key');
        console.log('✅ SET/GET test passed:', result);
        
        await client1.quit();
        console.log('✅ Disconnected gracefully');
        
    } catch (error) {
        console.error('❌ REDIS_URL method failed:', {
            message: error.message,
            code: error.code,
            stack: error.stack?.split('\n')?.[0]
        });
    }
    
    // Test 2: Using individual config (fallback method)
    console.log('\n=== Test 2: Using individual config ===');
    try {
        const client2 = createClient({
            username: 'default',
            password: 'H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr',
            socket: {
                host: 'redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com',
                port: 15687,
                tls: true,
                rejectUnauthorized: false,
                connectTimeout: 5000,
                reconnectStrategy: (retries) => {
                    console.log(`Reconnect attempt ${retries}`);
                    if (retries >= 3) return false;
                    return Math.min(retries * 300, 1000);
                }
            }
        });
        
        console.log('🚀 Connecting via individual config method...');
        await client2.connect();
        console.log('✅ Connected successfully via individual config!');
        
        // Test basic operations
        await client2.set('test-key-2', 'test-value-2');
        const result2 = await client2.get('test-key-2');
        console.log('✅ SET/GET test passed:', result2);
        
        await client2.quit();
        console.log('✅ Disconnected gracefully');
        
    } catch (error) {
        console.error('❌ Individual config method failed:', {
            message: error.message,
            code: error.code,
            stack: error.stack?.split('\n')?.[0]
        });
    }
    
    // Test 3: Without TLS (to see if TLS is the issue)
    console.log('\n=== Test 3: Without TLS ===');
    try {
        const client3 = createClient({
            username: 'default',
            password: 'H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr',
            socket: {
                host: 'redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com',
                port: 15687,
                connectTimeout: 5000,
                reconnectStrategy: (retries) => {
                    console.log(`Reconnect attempt ${retries}`);
                    if (retries >= 3) return false;
                    return Math.min(retries * 300, 1000);
                }
            }
        });
        
        console.log('🚀 Connecting without TLS...');
        await client3.connect();
        console.log('✅ Connected successfully without TLS!');
        
        await client3.quit();
        console.log('✅ Disconnected gracefully');
        
    } catch (error) {
        console.error('❌ Without TLS method failed:', {
            message: error.message,
            code: error.code,
            stack: error.stack?.split('\n')?.[0]
        });
    }
    
    console.log('\n🏁 Redis connection tests completed');
}

// Load environment variables
require('dotenv').config();

testRedisConnection().catch(console.error);
