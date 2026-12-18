import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyIntent, routeMode } from './prompt-intent.ts'

test('plain questions are chats even in Build or Plan', () => {
  for (const q of ['How do shipping zones work for a small bakery', 'what is a payment gateway?', 'Why is my site slow', 'Is Moolre available in Ghana?', 'Who are you']) {
    assert.equal(classifyIntent(q), 'question', q)
    assert.equal(routeMode(q, 'build'), 'chat', q)
    assert.equal(routeMode(q, 'plan'), 'chat', q)
    assert.equal(routeMode(q, 'chat'), 'chat', q)
  }
})

test('clear build requests are built even from Chat', () => {
  for (const q of ['Build me a shop for shea butter', 'create a booking site for my salon', 'Can you build a bakery website?', 'I want a store for my phone accessories', 'Add a gift set product', 'make it darker']) {
    assert.equal(classifyIntent(q), 'build', q)
    assert.equal(routeMode(q, 'chat'), 'build', q)
    assert.equal(routeMode(q, 'build'), 'build', q)
  }
})

test('plan stays a plan for a build request', () => {
  assert.equal(routeMode('Build me a shop for shea butter', 'plan'), 'plan')
})

test('unclear messages and attachments keep the chosen mode', () => {
  assert.equal(classifyIntent('Nkuto Naturals, handmade shea butter in Kumasi'), null)
  assert.equal(routeMode('Nkuto Naturals, handmade shea butter in Kumasi', 'chat'), 'chat')
  assert.equal(routeMode('Nkuto Naturals, handmade shea butter in Kumasi', 'build'), 'build')
  assert.equal(routeMode('what is this?', 'build', true), 'build')
})

test('looking up their own business data is a question, even without a question word', () => {
  for (const q of ['show my orders', 'check who buys from me', 'list my products', 'give me my sales for today', 'see my customers']) {
    assert.equal(classifyIntent(q), 'question', q)
    assert.equal(routeMode(q, 'build'), 'chat', q)
    assert.equal(routeMode(q, 'plan'), 'chat', q)
  }
})

test('changing their business data is not mistaken for a lookup', () => {
  for (const q of ['add a product', 'change my prices to 50', 'delete my orders']) {
    assert.notEqual(classifyIntent(q), 'question', q)
  }
})

test('invoice and customer-message requests are handled as chat from any mode, never built', () => {
  for (const q of ['Send an invoice to ama@example.com for 2 bags at 450', 'create an invoice for kofi@example.com: 1 tote 450', 'message all my customers about black friday', 'Email my customers: sale today', 'sms all my customers about the new arrivals']) {
    assert.equal(routeMode(q, 'build'), 'chat', q)
    assert.equal(routeMode(q, 'plan'), 'chat', q)
    assert.equal(routeMode(q, 'chat'), 'chat', q)
  }
})
