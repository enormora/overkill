export const basicCaseNodes = `[
engine.createTestCase({...metadata,title:'pass',body(scope){
    bodyCalls++;scope.assert(types.equal<string,string>());return scope.assert.collect();
}}),
engine.createTestCase({...metadata,title:'fail',body(scope){
    bodyCalls++;
    scope.assert.annotated('Wrong inferred type')(types.equal<string,number>());
    return scope.assert.collect();
}})
]`;
export const basicCases = `const nodes=${basicCaseNodes};`;

export const authoredAndSharedCases = `import {importedBody} from './dependency.ts';
function generic<T extends string>() {
    return test('generic',scope=>{
        bodyCalls++;scope.assert(types.assignableTo<T,string>());return scope.assert.collect();
    });
}

const parameterized=defineParameterizedTestBody((scope,data:number)=>{
    bodyCalls++;scope.assert(types.equal<typeof data,number>());return scope.assert.collect();
});
const macro=defineMacro(()=>test('macro',scope=>{
    bodyCalls++;scope.assert(types.equal<string,string>());return scope.assert.collect();
}));
const sharedCases=[suite('outer',[suite('inner',[
    generic<'literal'>(),macro(),test('parameterized',parameterized(1)),test('imported',importedBody),
    table({title:'rows',cases:[1,2],test:scope=>{
        bodyCalls++;scope.assert(types.equal<typeof scope.parameters,number>());return scope.assert.collect();
    }})
])])];

const original:engine.TestBody=scope=>{
    scope.assert(types.equal<string,string>());return scope.assert.collect();
};
const alias=(original satisfies engine.TestBody);
const wrapped=alias as engine.TestBody;
const define=test;
const body=(scope:engine.TestScope)=>{
    scope.assert(types.equal<string,string>());return scope.assert.collect();
};
const options={...metadata,title:'named',body};
const nodes=[
    ...sharedCases,
    test('bindings',scope=>{
        bodyCalls++;
        const value='literal' as const;
        scope.assert(types.equal<typeof value,'literal'>());
        scope.assert(types.notEqual<string,number>());
        scope.assert(types.assignableTo<'literal',string>());
        return scope.assert.collect();
    }),
    define('transparent',wrapped),
    engine.createTestCase(options),
    test('shadowed',scope=>{
        function unrelated(scope:{assert(value:boolean):void}){scope.assert(true);}
        scope.assert(types.equal<string,string>());return scope.assert.collect();
    })
];`;

export const rejectedAssertions = `function body(scope:engine.TestScope){
    scope.assert(types.equal<string,string>());return scope.assert.collect();
}
// @ts-expect-error
({body}={body:scope=>{scope.assert(types.equal<string,number>());return scope.assert.collect();}});
const rowBody:engine.TestBody=scope=>{
    scope.assert(types.equal<string,string>());return scope.assert.collect();
};
const rowOptions={...metadata,title:'rows',cases:[{...metadata,title:'row',parameters:1,body:rowBody},
    {...metadata,title:'other',parameters:2,body:rowBody}]};
const {cases}=rowOptions;
cases[0]!.body=scope=>{scope.assert(types.equal<string,number>());return scope.assert.collect();};
const original:engine.TestBody=scope=>{
    scope.assert(types.equal<string,string>());return scope.assert.collect();
};
const options={...metadata,title:'mutated',body:original};
options.body=scope=>{scope.assert(types.equal<string,number>());return scope.assert.collect();};
const first:engine.TestBody=scope=>{
    scope.assert(types.equal<string,string>());return scope.assert.collect();
};
const overrides:{body?:engine.TestBody}={body:((scope:engine.TestScope)=>{
    scope.assert(types.equal<string,number>());return scope.assert.collect();
})};
const nodes=[
    test('forwarded scope',scope=>{
        const box={scope};box.scope.assert.true(false);
        scope.assert(types.equal<string,string>());return scope.assert.collect();
    }),
    test('reassigned',body),
    engine.createTable(rowOptions),
    engine.createTestCase(options),
    test('detached',scope=>{
        const runtime=scope.assert;runtime.true(false);
        scope.assert(types.equal<string,string>());return scope.assert.collect();
    }),
    test('mixed',scope=>{
        scope.assert(types.equal<string,string>());scope.assert.true(true);return scope.assert.collect();
    }),
    test('mixed verdict',scope=>{
        scope.assert.true(true);
        scope.assert(types.notEqual<string,string>());
        return scope.assert.collect();
    }),
    engine.createTestCase({...metadata,title:'overridden',body:first,...overrides})
];`;

export const repeatedChecks = `import type { Value } from './dependency.ts';
const {Program}=await import('typescript-beta/async');
const diagnostics=Program.prototype.getGlobalDiagnostics;
Program.prototype.getGlobalDiagnostics=async function readDiagnostics(this:import('typescript-beta/async').Program){
    events.push('project-diagnostics');
    return await diagnostics.call(this);
};
const nodes=[test('valid',scope=>{
    scope.assert(types.equal<Value,{readonly value:string}>());
    return scope.assert.collect();
})];`;
