// Essential scroll-follow policy for the live chat: pin to bottom only while the reader
// is following; scrolling up releases the pin; search jumps dissociate the pin.
export const STICK_THRESHOLD_PX = 96

export interface ScrollMetrics {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}

export function isNearBottom(node: ScrollMetrics, threshold = STICK_THRESHOLD_PX): boolean {
  return node.scrollHeight - node.scrollTop - node.clientHeight < threshold
}

export function pinToBottom(node: Pick<ScrollMetrics, 'scrollHeight' | 'scrollTop'>): void {
  node.scrollTop = node.scrollHeight
}

export function findTurnElement(container: ParentNode, turnId: string): HTMLElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLElement>('.vc-turn')).find(
      (element) => element.getAttribute('data-turn') === turnId
    ) ?? null
  )
}
