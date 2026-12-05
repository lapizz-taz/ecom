import { describe, expect, it } from 'vitest'
import { districtAliases, findNameInText, placeFromAddress } from './bd-places.ts'

const district = (address: string) => placeFromAddress(address)?.district ?? null

describe('placeFromAddress', () => {
  it('reads the district written in the address, the last one winning', () => {
    expect(placeFromAddress('House 12, Road 5, Mirpur 10, Dhaka')).toEqual({ district: 'Dhaka', place: 'Mirpur', via: 'district' })
    expect(district('Kandirpar, Comilla')).toBe('Cumilla')
    expect(district('Station road, Chittagong')).toBe('Chattogram')
    expect(district('Sherpur, Bogra')).toBe('Bogura')
    expect(district('Mirpur, Kushtia')).toBe('Kushtia')
    expect(district("Kolatoli, Cox's Bazar")).toBe("Cox's Bazar")
  })

  it('does not take a road or shop named after a district for the district', () => {
    expect(district('Comilla Para, Ashulia')).toBe('Dhaka')
    expect(district('Sylhet Road, Moulvibazar')).toBe('Moulvibazar')
    expect(district('Dhaka road, Fatullah')).toBe('Narayanganj')
  })

  it('finds the district from a city area, upazila or union when none is written', () => {
    expect(placeFromAddress('Ashulia zirabo bns cng station')).toEqual({ district: 'Dhaka', place: 'Savar', via: 'area' })
    expect(placeFromAddress('Ashulia bazar, near the bus stand')).toEqual({ district: 'Dhaka', place: 'Savar', via: 'union' })
    expect(placeFromAddress('Flat 4B, Uttara sector-7')).toMatchObject({ district: 'Dhaka', place: 'Uttara', via: 'area' })
    expect(placeFromAddress('Savar bazar bus stand')).toMatchObject({ district: 'Dhaka', place: 'Savar', via: 'upazila' })
    expect(district('Tongi college gate')).toBe('Gazipur')
    expect(district('Agrabad commercial area')).toBe('Chattogram')
    expect(district('Bhaluka pilot school')).toBe('Mymensingh')
    expect(district('Zindabazar, near the jame mosque')).toBe('Sylhet')
  })

  it('reads Bangla addresses, with case endings', () => {
    expect(district('বাসা ১২, মিরপুর ১০')).toBe('Dhaka')
    expect(district('সাভারে, ব্যাংক টাউন')).toBe('Dhaka')
    expect(district('চকবাজার, কুমিল্লা')).toBe('Cumilla')
    expect(placeFromAddress('আশুলিয়া, জামগড়া')?.district).toBe('Dhaka')
  })

  it('says nothing when the address names no place it knows', () => {
    expect(placeFromAddress('')).toBeNull()
    expect(placeFromAddress(null)).toBeNull()
    expect(placeFromAddress('House 4, Road 2, near the big mosque')).toBeNull()
  })
})

describe('districtAliases', () => {
  it('gives the other spellings a courier may use', () => {
    expect(districtAliases('Chattogram')).toEqual(['Chattogram', 'chittagong', 'ctg'])
    expect(districtAliases('Netrokona')).toEqual(['Netrokona', 'netrakona'])
    expect(districtAliases('Comilla')).toEqual(['Comilla', 'Cumilla'])
    expect(districtAliases('Atlantis')).toEqual(['Atlantis'])
  })
})

describe('findNameInText', () => {
  const zones = [{ name: 'Mirpur 1' }, { name: 'Mirpur 10' }, { name: 'Dhanmondi' }, { name: 'Savar' }]
  it('picks the longest name written in the text', () => {
    expect(findNameInText(zones, (z) => z.name, 'House 3, Mirpur-10, Dhaka')).toEqual({ name: 'Mirpur 10' })
    expect(findNameInText(zones, (z) => z.name, 'Road 27, Dhanmondi')).toEqual({ name: 'Dhanmondi' })
    expect(findNameInText(zones, (z) => z.name, 'Ashulia')).toBeUndefined()
  })
})
