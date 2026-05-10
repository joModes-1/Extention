import { createClient } from 'redis';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const client = createClient({
    username: 'default',
    password: process.env.REDIS_PASSWORD,
    socket: {
        host: process.env.REDIS_HOST,
        port: parseInt(process.env.REDIS_PORT)
    }
});

async function runRedisTest() {
    try {
        client.on('error', err => console.error('Redis Client Error:', err));
        await client.connect();
        console.log('✅ Connected to Redis Cloud');

        console.log('--- Starting Tests ---');

        // 1. String Test (Simple Key-Value)
        await client.set('test_string', 'System Online');
        const stringVal = await client.get('test_string');
        console.log('1. String Test:', stringVal === 'System Online' ? 'PASS' : 'FAIL');

        // 2. Hash Test (Object Storage)
        await client.hSet('test_hash', {
            'app': 'VillaCode',
            'status': 'verified'
        });
        const hashVal = await client.hGetAll('test_hash');
        console.log('2. Hash Test:', hashVal.app === 'VillaCode' ? 'PASS' : 'FAIL');

        // 3. List Test (Queue Simulation)
        await client.rPush('test_list', ['task1', 'task2', 'task3']);
        const listLen = await client.lLen('test_list');
        console.log('3. List Test (Length):', listLen === 3 ? 'PASS' : 'FAIL');

        // 4. Atomic Increment Test
        await client.set('counter', 10);
        await client.incr('counter');
        const counterVal = await client.get('counter');
        console.log('4. Increment Test:', counterVal === '11' ? 'PASS' : 'FAIL');

        console.log('--- Cleaning Up ---');
        await client.del(['test_string', 'test_hash', 'test_list', 'counter']);
        
        console.log('✅ All tests completed successfully.');

    } catch (error) {
        console.error('❌ Test failed:', error);
    } finally {
        await client.disconnect();
        console.log('Disconnected.');
    }
}

runRedisTest();
