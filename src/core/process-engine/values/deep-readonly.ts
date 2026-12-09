export type DeepReadonly<Value> = Value extends (...args: never[]) => unknown ? Value : { readonly [Field in keyof Value]: DeepReadonly<Value[Field]> };
