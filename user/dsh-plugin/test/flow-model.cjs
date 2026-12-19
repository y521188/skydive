const { createRequire } = require('node:module')
const assert = require('node:assert/strict')
exports.name = 'offline'
exports.inject = ['llm']
exports.apply = ctx => {
  const { LlmAdapter } = createRequire(process.argv[1])('@deepseek-ai/dsh-llm')
  class Offline extends LlmAdapter {
    async * stream({messages,tools,system}) {
      const native = tools?.some(t => t.name === 'skydive_flow' && t.description.includes('configured windows'))
      const charmap = native && tools.some(t => t.name === 'skydive_flow' && t.description.includes('"104"'))
      const calculator = native && tools.some(t => t.name === 'skydive_flow' && t.description.includes('num4Button'))
      const group = tools?.some(t => t.name === 'skydive_flow' && t.description.includes('configured group'))
      let plan = group ? '["read","src_state"]\n["set","dst_topic","src_state"]\n["click","dst_save"]' :
        calculator ? '["click","num4Button"]\n["click","num2Button"]\n["read","CalculatorResults"]' :
        charmap ? '["set","104","A42"]\n["read","104"]' :
        '["set","topic","A42"]\n["click","save"]\n' + (native ? '["read","state"]' : '["read","result"]')
      if (system?.startsWith('Return JSON Lines only.')) {
        if (system.includes('One next command only')) {
          const {observations,completed}=JSON.parse(messages[0].content[0].text)
          const grouped=Object.hasOwn(observations,'src_state')
          if (grouped) assert.equal(observations.src_state,'pending')
          const status=grouped?observations.dst_state:observations.state
          assert.equal(status,completed.length===2?(grouped?'saved pending':'saved A42'):'pending')
          plan=(grouped?['["set","dst_topic","src_state"]','["click","dst_save"]','["done"]']:
            ['["set","topic","A42"]','["click","save"]','["done"]'])[completed.length]+'\n'
        }
        const end = plan.indexOf('\n') + 1
        yield { type:'block-start', index:0, blockType:'text' }
        yield { type:'text-delta', index:0, text:plan.slice(0,end) }
        yield { type:'text-delta', index:0, text:plan.slice(end) }
        yield { type:'block-end', index:0, block:{type:'text', text:plan} }
        yield { type:'usage', usage:{inputTokens:10,outputTokens:5} }
        yield { type:'finish', reason:{kind:'stop'} }
        return
      }
      const last = messages.at(-1)
      const done = last.role === 'tool'
      if (!done) {
        const name = 'skydive_flow', id = 'flow-one'
        assert.ok(tools.some(t => t.name === name))
        const streamed = tools.find(t=>t.name === name).parameters.properties.goal
        const args = JSON.stringify(streamed ? {goal:'Save A42 and read result'} : {plan})
        yield { type:'block-start', index:0, blockType:'tool-call' }
        yield { type:'tool-call-delta', index:0, id, name, argumentsDelta:args }
        yield { type:'block-end', index:0, block:{ type:'tool-call', id, name, arguments:args } }
      } else {
        const value = last.content.filter(c=>c.type==='text').map(c=>c.text).join('')
        const {steps,planner}=JSON.parse(value)
        const values = steps.map(s=>s.value)
        if (planner) {
          assert.equal(planner.rounds.length,3)
          assert.equal(planner.status,'planner_stopped')
          assert.equal(values.at(-1),group?'saved pending':'saved A42')
          assert.deepEqual(steps.filter(s=>s.op!=='read').map(s=>s.op),['set','click'])
        } else if (group) assert.deepEqual(values,['pending','pending','saved pending'])
        else if (calculator) {
          assert.equal(values.length, 3)
          assert.match(values[0], /\s4$/)
          assert.match(values[1], /\s42$/)
          assert.equal(values[1],values[2])
        } else assert.deepEqual(values,
          charmap ? ['A42','A42'] : native ? ['A42','saved A42','saved A42'] : ['A42','saved','record-A42'])
        const text = planner ? 'verified-observed' : calculator ? 'verified-calculator' : 'verified-A42'
        yield { type:'block-start', index:0, blockType:'text' }
        yield { type:'text-delta', index:0, text }
        yield { type:'block-end', index:0, block:{ type:'text', text } }
      }
      yield { type:'usage', usage:{inputTokens:10,outputTokens:5} }
      yield { type:'finish', reason:{kind:done?'stop':'tool-calls'} }
    }
  }
  ctx.llm.registerAdapter(['offline'], new Offline())
}
