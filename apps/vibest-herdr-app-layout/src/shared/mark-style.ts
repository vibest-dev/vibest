import * as herdr from "herdr"

const olderHerdrApp: Partial<typeof herdr> = herdr

export const lettersOn = (): boolean => olderHerdrApp.layoutOptions?.().space_marks === "letter"
