const fs = require('fs');

async function testLiveAPI() {
  console.log('=== TESTING LIVE NEXT.JS API (http://localhost:3000) ===\n');

  // Test 1: Test summarize endpoint
  console.log('1. Testing /api/ai action=summarize...');
  try {
    const sumRes = await fetch('http://localhost:3000/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'summarize',
        payload: {
          title: 'Database Normalization',
          content: 'Database normalization is the process of structuring a database, usually a relational database, in accordance with a series of normal forms in order to reduce data redundancy and improve data integrity. First normal form (1NF) sets basic rules: eliminate duplicate columns from the same table, create separate tables for each group of related data. Second normal form (2NF) addresses partial dependency. Third normal form (3NF) addresses transitive dependency.',
          style: 'key-concepts',
          depth: 'short',
        },
      }),
    });

    const sumData = await sumRes.json();
    console.log('Summarizer Status:', sumRes.status);
    console.log('Summarizer Result:\n', sumData.result);

    if (sumData.result) {
      if (sumData.result.includes('###') || sumData.result.includes('**') || sumData.result.includes('|---|')) {
        console.error('❌ FAILED: Summary still contains markdown artifacts');
      } else {
        console.log('✔ PASSED: Summary is in clean normal student notes format!');
      }
    }
  } catch (err) {
    console.error('Summarize API Error:', err);
  }

  // Test 2: Test RAG Chat query endpoint
  console.log('\n2. Testing /api/ai action=chat (RAG Assistant)...');
  try {
    const chatRes = await fetch('http://localhost:3000/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'chat',
        payload: {
          query: 'What are the main definitions and topics explained in DBMS_Full_Notes.pdf?',
          contextSources: [
            {
              title: 'DBMS_Full_Notes.pdf',
              content: 'LEC-1: Introduction to DBMS\n1. What is Data?\na. Data is a collection of raw, unorganized facts and details like text, observations, figures, symbols.\n2. Three-Schema Architecture:\nPhysical level, Conceptual level, External level.\n3. ACID Properties:\nAtomicity, Consistency, Isolation, Durability.',
              pages: [
                { num: 1, text: 'LEC-1: Introduction to DBMS\n1. What is Data?\na. Data is a collection of raw, unorganized facts and details like text, observations, figures, symbols.' },
                { num: 2, text: 'Three-Schema Architecture:\nPhysical level, Conceptual level, External level.' },
                { num: 3, text: 'ACID Properties:\nAtomicity, Consistency, Isolation, Durability.' },
              ],
              type: 'pdf',
            },
          ],
        },
      }),
    });

    const chatData = await chatRes.json();
    console.log('RAG Chat Status:', chatRes.status);
    console.log('RAG Answer Output:\n', chatData.answer);

    if (chatData.answer) {
      if (chatData.answer.includes('|---|') || chatData.answer.includes('| **') || chatData.answer.includes('**')) {
        console.error('❌ FAILED: RAG Answer still contains raw markdown tables or asterisks');
      } else {
        console.log('✔ PASSED: RAG Answer is in clean normal format, no raw markdown tables or asterisks!');
      }
    }
  } catch (err) {
    console.error('Chat API Error:', err);
  }

  // Test 3: Check Data Analytics Page 2 in resilient-store.json
  console.log('\n3. Testing Page 2 Extracted Text in Data Analytics document...');
  const storeData = JSON.parse(fs.readFileSync('.local-data/resilient-store.json', 'utf8'));
  const userMats = storeData.materials['user_1794894828561'] || [];
  const daDoc = userMats.find((m) => m.name.includes('Data analytics'));

  if (daDoc && daDoc.pages && daDoc.pages[1]) {
    const p2Text = daDoc.pages[1].text;
    console.log('Page 2 has diagram:', p2Text.includes('MAPREDUCE ARCHITECTURE DIAGRAM'));
    console.log('Page 2 has arrows:', p2Text.includes('──▶'));
    console.log('Page 2 diagram excerpt:\n', p2Text.slice(p2Text.indexOf('MAPREDUCE ARCHITECTURE DIAGRAM'), p2Text.indexOf('Steps :-')));
    if (p2Text.includes('MAPREDUCE ARCHITECTURE DIAGRAM') && p2Text.includes('──▶')) {
      console.log('✔ PASSED: Extracted text displays neat MapReduce diagram with arrows!');
    } else {
      console.error('❌ FAILED: Neat diagram missing in Page 2');
    }
  } else {
    console.error('❌ FAILED: Could not locate Data analytics document or page 2');
  }

  console.log('\n=== LIVE API TESTING COMPLETED ===');
}

testLiveAPI();
